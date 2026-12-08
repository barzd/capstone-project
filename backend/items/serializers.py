from datetime import time
from django.urls import NoReverseMatch, reverse
from django.utils import timezone
from rest_framework import serializers
from zoneinfo import ZoneInfo
from .models import Bookmark, Item, ItemCheckout, PickupAppointment
from .photos import move_photo_into, read_photo_upload

PICKUP_LOCATIONS = ("University Police", "Residence Hall Director")
PICKUP_TIME_ZONE = ZoneInfo("America/New_York")


class ItemSerializer(serializers.ModelSerializer):
    """Public view of an item.

    Privacy: anyone using the app can read these fields, so it never includes
    who reported the item (no names, emails, or account IDs).
    """

    id = serializers.CharField(read_only=True)
    # Optional photo upload (multipart form field "photo"). Write-only: the
    # image itself is served separately at photo_url.
    photo = serializers.FileField(write_only=True, required=False, allow_empty_file=False)
    photo_url = serializers.SerializerMethodField()

    class Meta:
        model = Item
        fields = [
            "id", "title", "description", "category", "color", "location",
            "status", "date", "created_at", "inventory_status", "inventory_date",
            "resolved_at", "resolved_via", "photo", "photo_url",
        ]

    def validate_photo(self, upload):
        return read_photo_upload(upload)

    def get_photo_url(self, item):
        if not item.photo_content_type:
            return None
        view = self.context.get("view")
        request = self.context.get("request")
        basename = getattr(view, "basename", None)
        if not basename or request is None:
            return None
        try:
            path = reverse(f"{basename}-photo", kwargs={"pk": str(item.pk)})
        except NoReverseMatch:
            return None
        url = request.build_absolute_uri(path)
        # The version changes whenever the photo is replaced, so the browser
        # downloads the new photo instead of reusing a cached copy.
        version = item.photo_version if isinstance(item.photo_version, str) else ""
        return f"{url}?v={version}" if version else url

    def create(self, validated_data):
        move_photo_into(validated_data)
        return super().create(validated_data)

    def update(self, instance, validated_data):
        move_photo_into(validated_data)
        return super().update(instance, validated_data)


class CheckoutItemInfoSerializer(ItemSerializer):
    """Public item details safe to display on the QR checkout form."""

    class Meta(ItemSerializer.Meta):
        exclude = None
        fields = [
            "id",
            "title",
            "category",
            "color",
            "location",
            "date",
            "photo_url",
        ]


class LostItemSerializer(ItemSerializer):
    class Meta(ItemSerializer.Meta):
        exclude = None
        fields = [
            "id",
            "title",
            "description",
            "category",
            "color",
            "location",
            "date",
            "photo",
            "photo_url",
        ]

    def create(self, validated_data):
        validated_data["status"] = "lost"
        return super().create(validated_data)


class MyReportSerializer(LostItemSerializer):
    status = serializers.CharField(read_only=True)
    inventory_status = serializers.CharField(read_only=True)

    class Meta(LostItemSerializer.Meta):
        fields = [
            *LostItemSerializer.Meta.fields,
            "status",
            "inventory_status",
        ]


class FoundItemCreateSerializer(ItemSerializer):
    storage_location = serializers.CharField(
        max_length=200, allow_blank=True, required=False, write_only=True,
    )
    matched_lost_item_id = serializers.PrimaryKeyRelatedField(
        source="matched_lost_item",
        queryset=Item.objects.filter(status="lost"),
        required=False,
        write_only=True,
    )

    class Meta(ItemSerializer.Meta):
        fields = [*ItemSerializer.Meta.fields, "storage_location", "matched_lost_item_id"]

    def create(self, validated_data):
        matched_lost_item = validated_data.pop("matched_lost_item", None)
        if matched_lost_item is not None:
            return self.update(matched_lost_item, validated_data)
        return super().create(validated_data)


class StaffItemSerializer(ItemSerializer):
    """Superuser-only view of an item.

    Staff need to know who turned an item in so they can follow up about
    checkouts. Only used when the logged-in user is a superuser.
    """

    reported_by_username = serializers.SerializerMethodField()
    reported_by_email = serializers.SerializerMethodField()

    class Meta(ItemSerializer.Meta):
        fields = [
            *ItemSerializer.Meta.fields, "storage_location",
            "reported_by_username", "reported_by_email",
        ]

    def get_reported_by_username(self, item):
        return item.reported_by.username if item.reported_by else None

    def get_reported_by_email(self, item):
        return item.reported_by.email if item.reported_by else None


class ItemCheckoutCreateSerializer(serializers.ModelSerializer):
    item_id = serializers.PrimaryKeyRelatedField(
        source="item",
        queryset=Item.objects.filter(
            status="found",
            inventory_status__in=["available", "claimed"],
        ),
    )

    class Meta:
        model = ItemCheckout
        fields = ["item_id", "name", "checked_out_date"]

    def validate_name(self, name):
        name = name.strip()
        if not name:
            raise serializers.ValidationError("Enter your name.")
        return name

    def validate_checked_out_date(self, checked_out_date):
        if checked_out_date > timezone.localdate():
            raise serializers.ValidationError(
                "The checkout date cannot be in the future."
            )
        return checked_out_date

    def validate(self, attrs):
        if ItemCheckout.objects.filter(item=attrs["item"]).exists():
            raise serializers.ValidationError(
                {"item_id": "This item already has a checkout record."}
            )
        return attrs


class ItemCheckoutReceiptSerializer(serializers.ModelSerializer):
    id = serializers.CharField(read_only=True)

    class Meta:
        model = ItemCheckout
        fields = ["id", "checked_out_date"]


class StaffItemCheckoutSerializer(serializers.ModelSerializer):
    id = serializers.CharField(read_only=True)

    class Meta:
        model = ItemCheckout
        fields = [
            "id",
            "item_title",
            "name",
            "checked_out_date",
        ]


class PickupAppointmentCreateSerializer(serializers.ModelSerializer):
    item_id = serializers.PrimaryKeyRelatedField(
        source="item",
        queryset=Item.objects.filter(
            status="found",
            inventory_status="available",
        ),
    )
    name = serializers.CharField(max_length=150)
    pickup_location = serializers.ChoiceField(choices=PICKUP_LOCATIONS)

    class Meta:
        model = PickupAppointment
        fields = ["item_id", "name", "scheduled_at", "pickup_location"]

    def validate_name(self, name):
        name = name.strip()
        if not name:
            raise serializers.ValidationError("Enter your name.")
        return name

    def validate_scheduled_at(self, scheduled_at):
        if scheduled_at <= timezone.now():
            raise serializers.ValidationError(
                "Choose a pickup time in the future."
            )
        if (
            scheduled_at.minute % 15 != 0
            or scheduled_at.second != 0
            or scheduled_at.microsecond != 0
        ):
            raise serializers.ValidationError(
                "Choose a pickup time in 15-minute increments."
            )
        pickup_local_time = scheduled_at.astimezone(PICKUP_TIME_ZONE).time()
        if not (time(9) <= pickup_local_time.replace(tzinfo=None) <= time(17)):
            raise serializers.ValidationError(
                "Choose a pickup time between 9:00 AM and 5:00 PM Eastern Time."
            )
        return scheduled_at

    def validate_pickup_location(self, pickup_location):
        pickup_location = pickup_location.strip()
        if not pickup_location:
            raise serializers.ValidationError("Enter a pickup location.")
        return pickup_location


class PickupAppointmentReceiptSerializer(serializers.ModelSerializer):
    id = serializers.CharField(read_only=True)

    class Meta:
        model = PickupAppointment
        fields = ["id", "scheduled_at"]


class PickupUpdateSerializer(serializers.ModelSerializer):
    id = serializers.CharField(read_only=True)

    class Meta:
        model = PickupAppointment
        fields = ["id", "item_title", "scheduled_at", "pickup_location", "status"]


class StaffPickupAppointmentSerializer(serializers.ModelSerializer):
    id = serializers.CharField(read_only=True)
    item_id = serializers.CharField(source="item_identifier", read_only=True)
    email = serializers.EmailField(source="scheduled_by.email", read_only=True)

    class Meta:
        model = PickupAppointment
        fields = [
            "id",
            "item_id",
            "item_title",
            "name",
            "email",
            "scheduled_at",
            "pickup_location",
            "status",
        ]


class ResolvedItemSerializer(serializers.ModelSerializer):
    """Public view of a resolved item for the Recently Resolved tab.

    Privacy: only what the public Lost Items and Inventory lists already show,
    minus the description (which can hold identifying details). Never who
    reported or collected the item.
    """

    id = serializers.CharField(read_only=True)
    resolved_via = serializers.SerializerMethodField()

    class Meta:
        model = Item
        fields = ["id", "title", "category", "location", "date", "resolved_at", "resolved_via"]

    def get_resolved_via(self, item):
        if item.resolved_via:
            return item.resolved_via
        # Items resolved before resolved_via existed: work it out from status.
        if item.status == "found":
            return "checkout"
        if item.inventory_status == "claimed":
            return "pickup"
        return "owner"


class BookmarkedItemSerializer(serializers.ModelSerializer):
    """The saved item's public details plus its current status.

    Privacy: the same details the public lists show, never who reported it or
    where staff are storing it.
    """

    id = serializers.CharField(read_only=True)
    photo_url = serializers.SerializerMethodField()

    class Meta:
        model = Item
        fields = [
            "id",
            "title",
            "description",
            "category",
            "color",
            "location",
            "date",
            "status",
            "inventory_status",
            "photo_url",
        ]

    def get_photo_url(self, item):
        # Photos are served by the list the item is in now; resolved items
        # aren't in either list, so they have no photo URL.
        basename = {"lost": "lost-items", "found": "inventory"}.get(item.status)
        request = self.context.get("request")
        if not basename or request is None or not item.photo_content_type:
            return None
        url = request.build_absolute_uri(
            reverse(f"{basename}-photo", kwargs={"pk": str(item.pk)})
        )
        version = item.photo_version if isinstance(item.photo_version, str) else ""
        return f"{url}?v={version}" if version else url


class BookmarkSerializer(serializers.ModelSerializer):
    id = serializers.CharField(read_only=True)
    item_id = serializers.PrimaryKeyRelatedField(
        source="item",
        queryset=Item.objects.filter(status__in=["lost", "found"]),
        write_only=True,
    )
    item = BookmarkedItemSerializer(read_only=True)
    status_changed = serializers.SerializerMethodField()

    class Meta:
        model = Bookmark
        fields = ["id", "item_id", "item", "saved_status", "status_changed", "created_at"]
        read_only_fields = ["saved_status", "created_at"]

    def get_status_changed(self, bookmark):
        return bool(bookmark.saved_status) and bookmark.saved_status != bookmark.item.status
