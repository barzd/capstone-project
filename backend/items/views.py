from rest_framework import mixins, serializers, viewsets
from rest_framework.exceptions import PermissionDenied, Throttled, ValidationError
from rest_framework.permissions import AllowAny, BasePermission, IsAuthenticated
from rest_framework.decorators import action, api_view, parser_classes, permission_classes
from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.response import Response
from datetime import timedelta

from django.db import IntegrityError
from django.db.models import Q
from django_mongodb_backend.transaction import atomic
from django.utils.decorators import method_decorator
from django.utils import timezone
from django.views.decorators.csrf import ensure_csrf_cookie
from config.rate_limits import exceeds_rate
from . import ai
from .models import Bookmark, Item, ItemCheckout, PickupAppointment
from .photos import photo_response, read_photo_upload
from .serializers import (
    BookmarkSerializer,
    CheckoutItemInfoSerializer,
    FoundItemCreateSerializer,
    ItemCheckoutCreateSerializer,
    ItemCheckoutReceiptSerializer,
    ItemSerializer,
    LostItemSerializer,
    MyReportSerializer,
    PickupAppointmentCreateSerializer,
    PickupAppointmentReceiptSerializer,
    PickupUpdateSerializer,
    ResolvedItemSerializer,
    StaffItemCheckoutSerializer,
    StaffPickupAppointmentSerializer,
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
    - /api/lost-items/mine/: the logged-in user's reports and recovered items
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
        if self.action in {"update", "partial_update", "destroy", "close", "matches"}:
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

    def get_serializer_class(self):
        if self.action == "mine":
            return MyReportSerializer
        return super().get_serializer_class()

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
        item.mark_resolved("owner")
        item.save(update_fields=["status", "resolved_at", "resolved_via"])

    @action(detail=True, methods=["get"])
    def photo(self, request, pk=None):
        """The report's photo (public, like the report itself)."""
        return photo_response(self.get_object())

    @action(detail=False, methods=["get"])
    def mine(self, request):
        items = (
            Item.objects.filter(
                reported_by=request.user,
                status__in=["lost", "found"],
            )
            .defer("photo")
            .order_by("-created_at")
        )
        return Response(self.get_serializer(items, many=True).data)

    @action(detail=True, methods=["get"])
    def matches(self, request, pk=None):
        """AI Matching: found items that may be this lost item.

        Only the report's owner (or a superuser) can ask, which also limits how
        often the paid AI API is called. If Claude fails, times out, or returns
        invalid output, rule-based matching is used instead ("source": "fallback").
        """
        lost_item = self.get_object()  # runs the owner-or-superuser check
        if exceeds_rate("ai-matches", request.user.pk, 20, 3600):
            raise Throttled()
        found_items = list(
            Item.objects.filter(status="found", inventory_status="available")
            .defer("photo")
            .order_by("-created_at")[:200]
        )
        suggestions, source = ai.suggest_matches(lost_item, found_items)
        return Response(self.build_match_response(request, found_items, suggestions, source))

    @staticmethod
    def build_match_response(request, found_items, suggestions, source):
        by_id = {str(item.pk): item for item in found_items}
        serializer = ItemSerializer(
            [by_id[match["id"]] for match in suggestions],
            many=True,
            context={"request": request, "view": _InventoryPhotoContext},
        )
        return {
            "source": source,
            "matches": [
                {**item_data, "match_score": match["score"], "match_reason": match["reason"]}
                for item_data, match in zip(serializer.data, suggestions)
            ],
        }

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
        if getattr(self, "action", None) == "create":
            return FoundItemCreateSerializer
        user = getattr(self.request, "user", None)
        if user is not None and user.is_authenticated and user.is_superuser:
            return StaffItemSerializer
        return ItemSerializer

    def perform_create(self, serializer):
        if serializer.validated_data.get("status") != "found":
            raise ValidationError(
                {"status": "The Inventory API only accepts found items."}
            )

        save_fields = {
            "inventory_status": "available",
            "inventory_date": timezone.localdate(),
        }
        if serializer.validated_data.get("matched_lost_item") is not None:
            if not self.request.user.is_superuser:
                raise PermissionDenied(
                    "Only staff can match a found item to an existing lost report."
                )
            serializer.save(**save_fields)
        else:
            serializer.save(reported_by=self.request.user, **save_fields)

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
    permission_classes = [IsSuperUser]

    def get_serializer_class(self):
        if self.action == "create":
            return ItemCheckoutCreateSerializer
        return StaffItemCheckoutSerializer

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        item = serializer.validated_data["item"]
        try:
            with atomic():
                serializer.save(item_identifier=str(item.pk), item_title=item.title)
                item.inventory_status = "claimed"
                item.mark_resolved("checkout")
                item.save(update_fields=["inventory_status", "resolved_at", "resolved_via"])
        except IntegrityError:
            if not ItemCheckout.objects.filter(item=item).exists():
                raise
            return Response(
                {"detail": "This item already has a checkout record."}, status=409,
            )
        return Response(
            ItemCheckoutReceiptSerializer(serializer.instance).data,
            status=201,
        )


@method_decorator(ensure_csrf_cookie, name="dispatch")
class PickupAppointmentViewSet(
    mixins.CreateModelMixin,
    mixins.ListModelMixin,
    viewsets.GenericViewSet,
):
    queryset = PickupAppointment.objects.all()

    def get_permissions(self):
        if self.action in ("create", "mine"):
            return [IsAuthenticated()]
        return [IsSuperUser()]

    def get_serializer_class(self):
        if self.action == "create":
            return PickupAppointmentCreateSerializer
        return StaffPickupAppointmentSerializer

    def perform_create(self, serializer):
        item = serializer.validated_data["item"]
        serializer.save(
            scheduled_by=self.request.user,
            item_identifier=str(item.pk),
            item_title=item.title,
        )

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        self.perform_create(serializer)
        receipt = PickupAppointmentReceiptSerializer(serializer.instance)
        return Response(receipt.data, status=201)

    @action(detail=False, methods=["get"])
    def mine(self, request):
        appointments = self.get_queryset().filter(
            scheduled_by=request.user
        ).order_by("-created_at")
        return Response(PickupUpdateSerializer(appointments, many=True).data)

    @action(detail=True, methods=["post"])
    def confirm(self, request, pk=None):
        appointment = self.get_object()
        self.complete_pickup(appointment)
        return Response(self.get_serializer(appointment).data)

    @staticmethod
    def complete_pickup(appointment):
        if appointment.status == "confirmed":
            return

        item = appointment.item
        if item and item.status == "found":
            item.status = "returned"
            item.inventory_status = "claimed"
            item.mark_resolved("pickup")
            item.save(
                update_fields=["status", "inventory_status", "resolved_at", "resolved_via"]
            )

        appointment.status = "confirmed"
        appointment.save(update_fields=["status"])


class ResolvedItemViewSet(viewsets.GenericViewSet):
    """Recently Resolved: items that made it back to their owners.

    Public, like the Lost Items and Inventory lists. An item counts as resolved
    when its owner marked the lost report recovered, a pickup was confirmed, or
    it was checked out with the QR form.
    """

    permission_classes = [AllowAny]
    serializer_class = ResolvedItemSerializer
    limit = 50

    def get_queryset(self):
        return (
            Item.objects.filter(
                Q(status="returned") | Q(status="found", inventory_status="claimed")
            )
            .defer("photo")
            .order_by("-resolved_at", "-created_at")
        )

    def list(self, request):
        queryset = self.get_queryset()
        now = timezone.now()
        return Response({
            "stats": {
                "this_week": queryset.filter(resolved_at__gte=now - timedelta(days=7)).count(),
                "last_30_days": queryset.filter(resolved_at__gte=now - timedelta(days=30)).count(),
                "total": queryset.count(),
            },
            "results": self.get_serializer(queryset[: self.limit], many=True).data,
        })


class BookmarkViewSet(
    mixins.CreateModelMixin,
    mixins.ListModelMixin,
    mixins.DestroyModelMixin,
    viewsets.GenericViewSet,
):
    """Saved Items: reports the signed-in user bookmarked.

    - GET /api/bookmarks/: your saved items with their current status
    - POST /api/bookmarks/ {"item_id": ...}: save an open lost or found report
      (saving one twice just returns the existing bookmark)
    - DELETE /api/bookmarks/<id>/: remove one of your bookmarks
    Everyone only ever sees and changes their own bookmarks.
    """

    serializer_class = BookmarkSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        return (
            Bookmark.objects.filter(user=self.request.user)
            .select_related("item")
            .order_by("-created_at")
        )

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        item = serializer.validated_data["item"]
        bookmark, created = Bookmark.objects.get_or_create(
            user=request.user,
            item=item,
            defaults={"saved_status": item.status},
        )
        return Response(
            self.get_serializer(bookmark).data,
            status=201 if created else 200,
        )


class _InventoryPhotoContext:
    """Lets ItemSerializer build /api/inventory/<id>/photo/ URLs for matches."""

    basename = "inventory"


@api_view(["POST"])
@permission_classes([IsAuthenticated])
@parser_classes([MultiPartParser, FormParser])
def describe_photo(request):
    """Item Descriptions: suggest title, category, color, and description.

    POST a multipart form with a "photo" field. Nothing is saved; the
    suggestions are only used to pre-fill the Report Found Item form.
    """
    if exceeds_rate("ai-photo", request.user.pk, 30, 3600):
        raise Throttled()
    upload = request.FILES.get("photo")
    if upload is None:
        raise ValidationError({"photo": "Please attach a photo."})
    try:
        photo = read_photo_upload(upload)
    except serializers.ValidationError as error:
        raise ValidationError({"photo": error.detail})
    try:
        suggestion = ai.describe_photo(photo["data"], photo["content_type"])
    except ai.AIUnavailable as error:
        return Response({"detail": str(error)}, status=503)
    return Response(suggestion)
