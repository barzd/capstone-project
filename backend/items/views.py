from rest_framework import mixins, viewsets
from rest_framework.exceptions import ValidationError
from rest_framework.permissions import AllowAny, BasePermission, IsAuthenticated
from rest_framework.decorators import action
from rest_framework.response import Response
from django.utils.decorators import method_decorator
from django.utils import timezone
from django.views.decorators.csrf import ensure_csrf_cookie
from .models import Item, ItemCheckout
from .photos import photo_response
from .serializers import (
    CheckoutItemInfoSerializer,
    ItemCheckoutCreateSerializer,
    ItemCheckoutReceiptSerializer,
    ItemSerializer,
    LostItemSerializer,
    StaffItemCheckoutSerializer,
    StaffItemSerializer,
)


class IsSuperUser(BasePermission):
    def has_permission(self, request, view):
        return bool(
            request.user
            and request.user.is_authenticated
            and request.user.is_superuser
        )


class IsOwnerOrSuperUser(BasePermission):
    """Only the person who submitted a report, or a superuser, may change it."""

    def has_object_permission(self, request, view, obj):
        user = request.user
        if not (user and user.is_authenticated):
            return False
        return bool(user.is_superuser or obj.reported_by_id == user.pk)


@method_decorator(ensure_csrf_cookie, name="dispatch")
class LostItemViewSet(viewsets.ModelViewSet):
    """Lost item reports.

    - Browsing reports: anyone (reporter details are never included)
    - Staff request queue: superuser only
    - Submitting a report: must be logged in
    - Editing, closing, or deleting a report: only its owner or a superuser
    - Resolving a report into inventory: superuser only
    - /api/lost-items/mine/: the logged-in user's own open reports
    - /api/lost-items/<id>/close/: owner marks the report as resolved
    """

    # defer("photo"): lists don't need the image bytes, only photo_url.
    queryset = Item.objects.filter(status="lost").defer("photo").order_by("-created_at")
    serializer_class = LostItemSerializer

    def get_permissions(self):
        if self.action in {"resolve", "staff"}:
            return [IsSuperUser()]
        if self.action in {"create", "mine"}:
            return [IsAuthenticated()]
        if self.action in {"update", "partial_update", "destroy", "close"}:
            return [IsAuthenticated(), IsOwnerOrSuperUser()]
        return [AllowAny()]

    @action(detail=False, methods=["get"])
    def staff(self, request):
        """List open requests for the staff inventory screen."""
        return self.list(request)

    def perform_create(self, serializer):
        # Always take the reporter from the session, never from the request
        # body, so nobody can submit a report as someone else.
        serializer.save(reported_by=self.request.user)

    @action(detail=True, methods=["post"])
    def close(self, request, pk=None):
        """Owner closes their report (e.g. they found the item).

        The report is kept for records but marked "returned", so it no longer
        appears in the public Lost Items list or in My Reports.
        """
        item = self.get_object()  # runs the owner-or-superuser check
        self.mark_as_closed(item)
        return Response(self.get_serializer(item).data)

    @staticmethod
    def mark_as_closed(item):
        item.status = "returned"
        item.save(update_fields=["status"])

    @action(detail=True, methods=["get"])
    def photo(self, request, pk=None):
        """The report's photo (public, like the report itself)."""
        return photo_response(self.get_object())

    @action(detail=False, methods=["get"])
    def mine(self, request):
        items = self.get_queryset().filter(reported_by=request.user)
        return Response(self.get_serializer(items, many=True).data)

    @action(detail=True, methods=["post"], permission_classes=[IsSuperUser])
    def resolve(self, request, pk=None):
        item = self.get_object()
        self.mark_as_found(item)
        return Response(self.get_serializer(item).data)

    @staticmethod
    def mark_as_found(item):
        item.status = "found"
        item.inventory_status = "available"
        item.inventory_date = timezone.localdate()
        item.save(
            update_fields=["status", "inventory_status", "inventory_date"]
        )


@method_decorator(ensure_csrf_cookie, name="dispatch")
class InventoryViewSet(
    mixins.CreateModelMixin,
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    mixins.DestroyModelMixin,
    viewsets.GenericViewSet,
):
    """Found items.

    - Browsing: anyone (reporter details are only shown to superusers)
    - Turning in a found item: must be logged in
    - Removing from inventory: superuser only
    """

    serializer_class = ItemSerializer
    permission_classes = [IsSuperUser]

    def get_permissions(self):
        if self.action == "staff":
            return [IsSuperUser()]
        if self.action in {
            "list",
            "retrieve",
            "photo",
            "checkout_info",
        }:
            return [AllowAny()]
        if self.action == "create":
            return [IsAuthenticated()]
        return super().get_permissions()

    def get_serializer_class(self):
        user = getattr(self.request, "user", None)
        if user is not None and user.is_authenticated and user.is_superuser:
            return StaffItemSerializer
        return ItemSerializer

    def perform_create(self, serializer):
        if serializer.validated_data.get("status") != "found":
            raise ValidationError(
                {"status": "The Inventory API only accepts found items."}
            )

        serializer.save(
            inventory_status="available",
            inventory_date=timezone.localdate(),
            reported_by=self.request.user,
        )

    @action(detail=True, methods=["get"])
    def photo(self, request, pk=None):
        """The found item's photo (public, like the inventory list)."""
        return photo_response(self.get_object())

    def get_queryset(self):
        # defer("photo"): lists don't need the image bytes, only photo_url.
        queryset = Item.objects.filter(status="found")
        if self.action == "checkout_info":
            queryset = queryset.filter(
                inventory_status__in=["available", "claimed"]
            )
        return queryset.defer("photo").order_by("-created_at")

    @action(detail=False, methods=["get"])
    def staff(self, request):
        items = self.filter_queryset(self.get_queryset())
        serializer = self.get_serializer(items, many=True)
        return Response(serializer.data)

    @action(detail=True, methods=["get"], url_path="checkout-info")
    def checkout_info(self, request, pk=None):
        item = self.get_object()
        if ItemCheckout.objects.filter(item=item).exists():
            return Response(
                {"detail": "This item already has a checkout record."},
                status=409,
            )
        serializer = CheckoutItemInfoSerializer(
            item,
            context=self.get_serializer_context(),
        )
        return Response(serializer.data)


class ItemCheckoutViewSet(
    mixins.CreateModelMixin,
    mixins.ListModelMixin,
    mixins.DestroyModelMixin,
    viewsets.GenericViewSet,
):
    queryset = ItemCheckout.objects.all().order_by("-recorded_at")

    def get_permissions(self):
        if self.action == "create":
            return [AllowAny()]
        return [IsSuperUser()]

    def get_serializer_class(self):
        if self.action == "create":
            return ItemCheckoutCreateSerializer
        return StaffItemCheckoutSerializer

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        item = serializer.validated_data["item"]
        item.inventory_status = "claimed"
        item.save(update_fields=["inventory_status"])
        serializer.save(
            item_identifier=str(item.pk),
            item_title=item.title,
        )
        return Response(
            ItemCheckoutReceiptSerializer(serializer.instance).data,
            status=201,
        )
