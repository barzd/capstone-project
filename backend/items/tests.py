import os
from datetime import date, datetime, timedelta, timezone as dt_timezone
from unittest.mock import MagicMock, Mock, patch

from bson import ObjectId
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.cache import cache
from django.http import Http404
from django.db import IntegrityError
from django.db.models import Q
from django.test import RequestFactory, SimpleTestCase, override_settings
from django.urls import resolve, reverse
from django.utils import timezone as djtimezone
from rest_framework import serializers
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.test import APIRequestFactory, force_authenticate

from config.password_reset import forgot_password, reset_password

from items import ai
from items.models import Item, PickupAppointment
from items.photos import MAX_PHOTO_BYTES, move_photo_into, photo_response
from items.serializers import (
    BookmarkSerializer,
    BookmarkedItemSerializer,
    CheckoutItemInfoSerializer,
    FoundItemCreateSerializer,
    ItemCheckoutCreateSerializer,
    ItemSerializer,
    LostItemSerializer,
    MyReportSerializer,
    ResolvedItemSerializer,
    PickupAppointmentCreateSerializer,
    PickupAppointmentReceiptSerializer,
    StaffPickupAppointmentSerializer,
    StaffItemCheckoutSerializer,
    StaffItemSerializer,
)
from items.views import (
    BookmarkViewSet,
    InventoryViewSet,
    ItemCheckoutViewSet,
    IsOwnerOrSuperUser,
    IsSuperUser,
    LostItemViewSet,
    PickupAppointmentViewSet,
    ResolvedItemViewSet,
)


class LostItemSerializerTests(SimpleTestCase):
    def test_lost_item_api_only_exposes_lost_report_fields(self):
        serializer = LostItemSerializer()

        self.assertEqual(
            set(serializer.fields),
            {
                "id",
                "title",
                "description",
                "category",
                "color",
                "location",
                "date",
                "photo",
                "photo_url",
            },
        )
        self.assertNotIn("status", serializer.fields)
        self.assertNotIn("inventory_status", serializer.fields)
        self.assertNotIn("storage_location", serializer.fields)
        self.assertNotIn("inventory_date", serializer.fields)


class LostItemViewSetTests(SimpleTestCase):
    @patch("items.views.Item.objects.filter")
    def test_my_reports_includes_owned_found_items_for_pickup(self, filter_items):
        user = make_user(7)
        queryset = Mock()
        filter_items.return_value.defer.return_value.order_by.return_value = queryset
        view = LostItemViewSet()
        view.request = Mock(user=user)
        view.get_serializer = Mock(return_value=Mock(data=[]))

        response = view.mine(view.request)

        filter_items.assert_called_once_with(
            reported_by=user,
            status__in=["lost", "found"],
        )
        filter_items.return_value.defer.assert_called_once_with("photo")
        filter_items.return_value.defer.return_value.order_by.assert_called_once_with(
            "-created_at"
        )
        self.assertEqual(response.data, [])

    @patch.object(LostItemViewSet, "get_queryset", return_value=[])
    def test_staff_request_queue_requires_superuser(self, get_queryset):
        url = reverse("lost-items-staff")
        view = resolve(url).func

        for user, expected_status in (
            (None, 403),
            (make_user(1), 403),
            (Mock(is_authenticated=True, is_staff=True, is_superuser=False), 403),
            (make_user(2, is_superuser=True), 200),
        ):
            with self.subTest(user=user):
                request = APIRequestFactory().get(url)
                if user is not None:
                    force_authenticate(request, user=user)
                self.assertEqual(view(request).status_code, expected_status)

        get_queryset.assert_called_once_with()

    @patch("items.views.timezone.localdate", return_value=date(2026, 11, 4))
    def test_resolving_lost_item_adds_it_to_inventory(self, localdate):
        item = Mock()

        LostItemViewSet.mark_as_found(item)

        self.assertEqual(item.status, "found")
        self.assertEqual(item.inventory_status, "available")
        self.assertEqual(item.inventory_date, date(2026, 11, 4))
        item.save.assert_called_once_with(
            update_fields=["status", "inventory_status", "inventory_date"]
        )

    def test_resolving_lost_item_requires_superuser(self):
        view = LostItemViewSet()
        view.action = "resolve"

        self.assertIsInstance(view.get_permissions()[0], IsSuperUser)


class InventoryViewSetTests(SimpleTestCase):
    def test_inventory_create_accepts_optional_lost_report_match(self):
        self.assertIn(
            "matched_lost_item_id",
            FoundItemCreateSerializer().fields,
        )
        view = InventoryViewSet()
        view.action = "create"
        self.assertIs(
            view.get_serializer_class(),
            FoundItemCreateSerializer,
        )

    def test_matching_found_item_updates_selected_lost_report(self):
        serializer = FoundItemCreateSerializer()
        lost_item = Mock()
        found_item = Mock()

        with patch.object(serializer, "update", return_value=found_item) as update:
            result = serializer.create(
                {"matched_lost_item": lost_item, "title": "Water bottle"}
            )

        update.assert_called_once_with(
            lost_item,
            {"title": "Water bottle"},
        )
        self.assertIs(result, found_item)

    def test_inventory_read_access_is_public(self):
        for action in ("list", "retrieve"):
            view = InventoryViewSet()
            view.action = action

            self.assertIsInstance(view.get_permissions()[0], AllowAny)

    def test_staff_inventory_requires_a_superuser(self):
        view = InventoryViewSet()
        view.action = "staff"

        self.assertIsInstance(view.get_permissions()[0], IsSuperUser)

    def test_inventory_deletion_remains_superuser_only(self):
        view = InventoryViewSet()
        view.action = "destroy"

        self.assertIsInstance(view.get_permissions()[0], IsSuperUser)

    @patch("items.views.timezone.localdate", return_value=date(2026, 11, 4))
    def test_found_item_is_added_to_inventory(self, localdate):
        item_serializer = Mock()
        item_serializer.validated_data = {"status": "found"}
        view = InventoryViewSet()
        view.request = Mock(user=Mock(name="finder"))

        view.perform_create(item_serializer)

        item_serializer.save.assert_called_once_with(
            inventory_status="available",
            inventory_date=date(2026, 11, 4),
            reported_by=view.request.user,
        )

    def test_only_staff_can_match_existing_lost_reports(self):
        serializer = Mock(
            validated_data={
                "status": "found",
                "matched_lost_item": Mock(),
            }
        )
        view = InventoryViewSet()
        view.request = Mock(user=make_user(7))

        with self.assertRaisesMessage(
            PermissionDenied,
            "Only staff can match a found item to an existing lost report.",
        ):
            view.perform_create(serializer)

        serializer.save.assert_not_called()

    def test_lost_item_is_rejected_by_inventory(self):
        item_serializer = Mock()
        item_serializer.validated_data = {"status": "lost"}

        with self.assertRaisesMessage(
            ValidationError, "The Inventory API only accepts found items."
        ):
            InventoryViewSet().perform_create(item_serializer)

        item_serializer.save.assert_not_called()

    def test_item_id_is_generated_by_database_and_read_only_in_api(self):
        self.assertTrue(Item._meta.pk.auto_created)
        self.assertTrue(ItemSerializer().fields["id"].read_only)


class ItemCheckoutViewSetTests(SimpleTestCase):
    def test_checkout_submission_and_log_require_staff(self):
        for action in ("create", "list", "destroy"):
            staff_view = ItemCheckoutViewSet()
            staff_view.action = action
            self.assertIsInstance(staff_view.get_permissions()[0], IsSuperUser)

    def test_anonymous_and_nonstaff_checkout_is_rejected(self):
        view = ItemCheckoutViewSet.as_view({"post": "create"})
        factory = APIRequestFactory()
        request = factory.post("/api/checkouts/", {}, format="json")
        self.assertEqual(view(request).status_code, 403)
        request = factory.post("/api/checkouts/", {}, format="json")
        force_authenticate(request, user=Mock(is_authenticated=True, is_superuser=False))
        self.assertEqual(view(request).status_code, 403)

    def test_checkout_form_and_staff_log_expose_only_required_fields(self):
        self.assertEqual(
            set(ItemCheckoutCreateSerializer().fields),
            {"item_id", "name", "checked_out_date"},
        )
        self.assertEqual(
            set(CheckoutItemInfoSerializer().fields),
            {"id", "title", "category", "color", "location", "date", "photo_url"},
        )
        self.assertEqual(
            set(StaffItemCheckoutSerializer().fields),
            {"id", "item_title", "name", "checked_out_date"},
        )

    def test_checkout_name_is_trimmed_and_must_not_be_blank(self):
        serializer = ItemCheckoutCreateSerializer()

        self.assertEqual(serializer.validate_name("  Alex Smith  "), "Alex Smith")
        with self.assertRaisesMessage(ValidationError, "Enter your name."):
            serializer.validate_name("   ")

    @patch("items.serializers.timezone.localdate", return_value=date(2026, 11, 4))
    def test_checkout_date_cannot_be_in_the_future(self, localdate):
        serializer = ItemCheckoutCreateSerializer()

        with self.assertRaisesMessage(
            ValidationError, "The checkout date cannot be in the future."
        ):
            serializer.validate_checked_out_date(date(2026, 11, 5))

    @patch("items.serializers.ItemCheckout.objects.filter")
    def test_existing_checkout_prevents_another_checkout(self, checkout_filter):
        checkout_filter.return_value.exists.return_value = True
        serializer = ItemCheckoutCreateSerializer()

        with self.assertRaisesMessage(
            ValidationError, "This item already has a checkout record."
        ):
            serializer.validate({"item": Mock()})

    @patch("items.views.atomic")
    @patch("items.views.ItemCheckoutReceiptSerializer")
    def test_checkout_records_item_snapshot_and_marks_item_claimed(self, receipt, atomic):
        item = Mock(pk="item-123", title="Blue water bottle")
        serializer = Mock(
            validated_data={"item": item},
            instance=Mock(),
        )
        serializer.is_valid.return_value = True
        view = ItemCheckoutViewSet()
        view.get_serializer = Mock(return_value=serializer)
        view.request = Mock(data={})
        receipt.return_value.data = {"checked_out_date": "2026-11-04"}

        response = view.create(view.request)

        self.assertEqual(response.status_code, 201)
        item.save.assert_called_once_with(
            update_fields=["inventory_status", "resolved_at", "resolved_via"]
        )
        self.assertEqual(item.inventory_status, "claimed")
        item.mark_resolved.assert_called_once_with("checkout")
        serializer.save.assert_called_once_with(
            item_identifier="item-123",
            item_title="Blue water bottle",
        )

    @patch("items.views.atomic")
    @patch("items.views.ItemCheckout.objects.filter")
    def test_concurrent_checkout_conflict_does_not_change_inventory(self, existing, atomic):
        existing.return_value.exists.return_value = True
        item = Mock(pk="item-123", title="Blue water bottle")
        serializer = Mock(validated_data={"item": item})
        serializer.save.side_effect = IntegrityError
        view = ItemCheckoutViewSet()
        view.get_serializer = Mock(return_value=serializer)

        response = view.create(Mock(data={}))

        self.assertEqual(response.status_code, 409)
        item.save.assert_not_called()

    def test_storage_location_is_staff_only_on_read(self):
        self.assertNotIn("storage_location", ItemSerializer().fields)
        self.assertTrue(FoundItemCreateSerializer().fields["storage_location"].write_only)
        self.assertIn("storage_location", StaffItemSerializer().fields)


@override_settings(CACHES={"default": {
    "BACKEND": "django.core.cache.backends.locmem.LocMemCache",
    "LOCATION": "password-reset-security-tests",
}})
class PasswordResetSecurityTests(SimpleTestCase):
    def setUp(self):
        cache.clear()
        self.addCleanup(cache.clear)
        self.factory = RequestFactory()

    def test_rejects_non_object_and_non_string_payloads(self):
        for view in (forgot_password, reset_password):
            for body in ("null", "[]", '{"email":42,"uid":42}'):
                with self.subTest(view=view.__name__, body=body):
                    request = self.factory.post("/", body, content_type="application/json")
                    self.assertEqual(view(request).status_code, 400)

    @override_settings(DEBUG=False)
    @patch.dict(os.environ, {"EMAIL_HOST": ""})
    @patch("config.password_reset.User.objects.filter")
    def test_production_without_smtp_does_not_generate_a_reset_link(self, users):
        request = self.factory.post("/", {"email": "student@example.com"}, content_type="application/json")
        with self.assertLogs("config.password_reset", level="ERROR") as logs:
            self.assertEqual(forgot_password(request).status_code, 200)
        users.assert_not_called()
        self.assertNotIn("student@example.com", " ".join(logs.output))

    @patch("config.password_reset.User.objects.filter")
    @patch("config.rate_limits.time.time", return_value=10_000)
    def test_reset_email_rate_limit_is_case_insensitive(self, now, users):
        users.return_value.first.return_value = None
        emails = ["student@example.com"] * 3 + ["STUDENT@example.com"]
        for email in emails:
            request = self.factory.post("/", {"email": email}, content_type="application/json")
            with override_settings(DEBUG=True):
                self.assertEqual(forgot_password(request).status_code, 200)
        self.assertEqual(users.call_count, 3)


class PickupAppointmentTests(SimpleTestCase):
    @patch.object(PickupAppointmentViewSet, "get_queryset")
    def test_pickup_updates_are_private_to_the_account(self, get_queryset):
        url = reverse("pickup-appointments-mine")
        view = resolve(url).func
        factory = APIRequestFactory()
        self.assertIn(view(factory.get(url)).status_code, (401, 403))
        get_queryset.assert_not_called()

        user = Mock(is_authenticated=True)
        request = factory.get(url)
        force_authenticate(request, user=user)
        appointments = get_queryset.return_value
        appointments.filter.return_value.order_by.return_value = [
            PickupAppointment(
                item_title="Water bottle",
                name="Private pickup name",
                pickup_location="University Police",
                scheduled_at=datetime(2026, 11, 4, 15, tzinfo=dt_timezone.utc),
                status="confirmed",
            )
        ]

        response = view(request)

        appointments.filter.assert_called_once_with(scheduled_by=user)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data[0]["status"], "confirmed")
        self.assertNotIn("name", response.data[0])
        self.assertNotIn("email", response.data[0])

    def test_booking_requires_authentication_and_staff_list_requires_superuser(self):
        create_view = PickupAppointmentViewSet()
        create_view.action = "create"
        self.assertIsInstance(create_view.get_permissions()[0], IsAuthenticated)

        list_view = PickupAppointmentViewSet()
        list_view.action = "list"
        self.assertIsInstance(list_view.get_permissions()[0], IsSuperUser)

        confirm_view = PickupAppointmentViewSet()
        confirm_view.action = "confirm"
        self.assertIsInstance(confirm_view.get_permissions()[0], IsSuperUser)

    def test_user_and_staff_serializers_expose_only_appointment_fields(self):
        create_serializer = PickupAppointmentCreateSerializer()
        self.assertEqual(
            set(create_serializer.fields),
            {"item_id", "name", "scheduled_at", "pickup_location"},
        )
        self.assertTrue(create_serializer.fields["name"].required)
        self.assertEqual(
            set(create_serializer.fields["pickup_location"].choices),
            {"University Police", "Residence Hall Director"},
        )
        self.assertEqual(
            set(StaffPickupAppointmentSerializer().fields),
            {
                "id",
                "item_id",
                "item_title",
                "name",
                "email",
                "scheduled_at",
                "pickup_location",
                "status",
            },
        )
        self.assertEqual(
            set(PickupAppointmentReceiptSerializer().fields),
            {"id", "scheduled_at"},
        )

    @patch("items.serializers.timezone.now")
    def test_pickup_time_must_be_in_the_future(self, now):
        current_time = datetime(2026, 11, 4, 14, 0, tzinfo=dt_timezone.utc)
        now.return_value = current_time
        serializer = PickupAppointmentCreateSerializer()

        self.assertEqual(
            serializer.validate_scheduled_at(
                current_time + timedelta(hours=1)
            ),
            current_time + timedelta(hours=1),
        )
        with self.assertRaisesMessage(
            ValidationError, "Choose a pickup time in the future."
        ):
            serializer.validate_scheduled_at(current_time)

    def test_pickup_location_is_trimmed_and_cannot_be_blank(self):
        serializer = PickupAppointmentCreateSerializer()

        self.assertEqual(
            serializer.validate_pickup_location("  Library  "),
            "Library",
        )
        with self.assertRaisesMessage(
            ValidationError, "Enter a pickup location."
        ):
            serializer.validate_pickup_location("   ")

    def test_pickup_name_is_trimmed_and_cannot_be_blank(self):
        serializer = PickupAppointmentCreateSerializer()

        self.assertEqual(serializer.validate_name("  Alex Smith  "), "Alex Smith")
        with self.assertRaisesMessage(ValidationError, "Enter your name."):
            serializer.validate_name("   ")

    @patch("items.serializers.timezone.now")
    def test_pickup_time_uses_fifteen_minute_increments(self, now):
        current_time = datetime(2026, 11, 4, 12, 0, tzinfo=dt_timezone.utc)
        now.return_value = current_time
        serializer = PickupAppointmentCreateSerializer()

        self.assertEqual(
            serializer.validate_scheduled_at(
                datetime(2026, 11, 4, 15, 15, tzinfo=dt_timezone.utc)
            ),
            datetime(2026, 11, 4, 15, 15, tzinfo=dt_timezone.utc),
        )
        with self.assertRaisesMessage(
            ValidationError, "Choose a pickup time in 15-minute increments."
        ):
            serializer.validate_scheduled_at(
                datetime(2026, 11, 4, 15, 10, tzinfo=dt_timezone.utc)
            )

    @patch("items.serializers.timezone.now")
    def test_pickup_time_must_be_between_nine_am_and_five_pm_eastern(self, now):
        now.return_value = datetime(
            2026, 11, 4, 12, 0, tzinfo=dt_timezone.utc
        )
        serializer = PickupAppointmentCreateSerializer()

        for allowed_time in (
            datetime(2026, 11, 4, 14, 0, tzinfo=dt_timezone.utc),
            datetime(2026, 11, 4, 22, 0, tzinfo=dt_timezone.utc),
        ):
            self.assertEqual(
                serializer.validate_scheduled_at(allowed_time), allowed_time
            )

        for disallowed_time in (
            datetime(2026, 11, 4, 13, 45, tzinfo=dt_timezone.utc),
            datetime(2026, 11, 4, 22, 15, tzinfo=dt_timezone.utc),
        ):
            with self.assertRaisesMessage(
                ValidationError,
                "Choose a pickup time between 9:00 AM and 5:00 PM Eastern Time.",
            ):
                serializer.validate_scheduled_at(disallowed_time)

    def test_appointment_is_tied_to_logged_in_user_and_item_snapshot(self):
        item = Mock(pk="item-123", title="Blue water bottle")
        serializer = Mock(validated_data={"item": item})
        view = PickupAppointmentViewSet()
        view.request = Mock(user=make_user(7))

        view.perform_create(serializer)

        serializer.save.assert_called_once_with(
            scheduled_by=view.request.user,
            item_identifier="item-123",
            item_title="Blue water bottle",
        )

    def test_confirming_pickup_marks_item_returned_and_appointment_confirmed(self):
        item = Mock(status="found", inventory_status="available")
        appointment = Mock(status="scheduled", item=item)

        PickupAppointmentViewSet.complete_pickup(appointment)

        self.assertEqual(item.status, "returned")
        self.assertEqual(item.inventory_status, "claimed")
        item.save.assert_called_once_with(
            update_fields=["status", "inventory_status", "resolved_at", "resolved_via"]
        )
        item.mark_resolved.assert_called_once_with("pickup")
        self.assertEqual(appointment.status, "confirmed")
        appointment.save.assert_called_once_with(update_fields=["status"])

    def test_confirming_appointment_twice_does_not_repeat_item_update(self):
        item = Mock(status="returned", inventory_status="claimed")
        appointment = Mock(status="confirmed", item=item)

        PickupAppointmentViewSet.complete_pickup(appointment)

        item.save.assert_not_called()
        appointment.save.assert_not_called()

    @patch("items.views.PickupAppointmentReceiptSerializer")
    def test_create_returns_json_safe_receipt(self, receipt_serializer):
        item = Mock(pk="item-123", title="Blue water bottle")
        serializer = Mock(
            validated_data={"item": item},
            instance=Mock(),
        )
        serializer.is_valid.return_value = True
        view = PickupAppointmentViewSet()
        view.get_serializer = Mock(return_value=serializer)
        view.request = Mock(data={}, user=make_user(7))
        receipt_serializer.return_value.data = {
            "id": "appointment-123",
            "scheduled_at": "2026-11-04T15:15:00Z",
        }

        response = view.create(view.request)

        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.data, receipt_serializer.return_value.data)
        serializer.save.assert_called_once_with(
            scheduled_by=view.request.user,
            item_identifier="item-123",
            item_title="Blue water bottle",
        )

    def test_receipt_converts_mongo_object_id_to_string(self):
        appointment_id = ObjectId()
        appointment = PickupAppointment(
            pk=appointment_id,
            item_identifier="item-123",
            item_title="Blue water bottle",
            name="Alex Smith",
            scheduled_at=datetime(2026, 11, 4, 15, 15, tzinfo=dt_timezone.utc),
            pickup_location="University Police",
        )

        receipt = PickupAppointmentReceiptSerializer(appointment).data

        self.assertEqual(receipt["id"], str(appointment_id))
        self.assertIsInstance(receipt["id"], str)


def make_user(pk, *, is_superuser=False, is_authenticated=True):
    return Mock(pk=pk, is_superuser=is_superuser, is_authenticated=is_authenticated)


class PrivacyProtectionTests(SimpleTestCase):
    """User story: Privacy Protection.

    As a student, I want my personal information to stay private, so that my
    contact details are not shown to everyone using the system.
    """

    # --- Reporter details are never public --------------------------------

    def test_public_serializers_never_include_reporter(self):
        for serializer in (ItemSerializer(), LostItemSerializer()):
            fields = set(serializer.fields)
            self.assertNotIn("reported_by", fields)
            self.assertNotIn("reported_by_username", fields)
            self.assertNotIn("reported_by_email", fields)

    def test_my_report_serializer_exposes_pickup_eligibility(self):
        fields = set(MyReportSerializer().fields)
        self.assertIn("status", fields)
        self.assertIn("inventory_status", fields)
        self.assertNotIn("reported_by", fields)

        view = LostItemViewSet()
        view.action = "mine"
        self.assertIs(view.get_serializer_class(), MyReportSerializer)

    def test_staff_serializer_shows_reporter_for_follow_up(self):
        fields = set(StaffItemSerializer().fields)
        self.assertIn("reported_by_username", fields)
        self.assertIn("reported_by_email", fields)
        self.assertNotIn("reported_by", fields)

    def test_only_superusers_get_reporter_details_in_inventory(self):
        cases = [
            (make_user(1, is_superuser=True), StaffItemSerializer),
            (make_user(2), ItemSerializer),
            (make_user(None, is_authenticated=False), ItemSerializer),
        ]
        for user, expected in cases:
            view = InventoryViewSet()
            view.request = Mock(user=user)
            self.assertIs(view.get_serializer_class(), expected)

    # --- Reports are tied to the logged-in user ---------------------------

    def test_submitting_reports_requires_login(self):
        for viewset in (LostItemViewSet, InventoryViewSet):
            view = viewset()
            view.action = "create"
            self.assertIsInstance(view.get_permissions()[0], IsAuthenticated)

    def test_lost_report_is_saved_with_logged_in_user(self):
        item_serializer = Mock()
        view = LostItemViewSet()
        view.request = Mock(user=make_user(7))

        view.perform_create(item_serializer)

        item_serializer.save.assert_called_once_with(reported_by=view.request.user)

    def test_reporter_cannot_be_set_through_the_api(self):
        self.assertNotIn("reported_by", LostItemSerializer().fields)
        self.assertNotIn("reported_by", ItemSerializer().fields)

    # --- Only the owner (or staff) can change a report --------------------

    def test_editing_or_deleting_lost_report_checks_ownership(self):
        for action in ("update", "partial_update", "destroy"):
            view = LostItemViewSet()
            view.action = action
            permissions = view.get_permissions()
            self.assertIsInstance(permissions[0], IsAuthenticated)
            self.assertIsInstance(permissions[1], IsOwnerOrSuperUser)

    def test_browsing_lost_reports_stays_public(self):
        for action in ("list", "retrieve"):
            view = LostItemViewSet()
            view.action = action
            self.assertIsInstance(view.get_permissions()[0], AllowAny)

    def test_owner_or_superuser_permission(self):
        permission = IsOwnerOrSuperUser()
        report = Mock(reported_by_id=1)
        cases = [
            (make_user(1), True),                          # owner
            (make_user(2), False),                         # another student
            (make_user(3, is_superuser=True), True),       # staff
            (make_user(None, is_authenticated=False), False),  # logged out
        ]
        for user, allowed in cases:
            request = Mock(user=user)
            self.assertEqual(
                permission.has_object_permission(request, None, report), allowed
            )

    def test_reports_without_an_owner_can_only_be_changed_by_staff(self):
        permission = IsOwnerOrSuperUser()
        old_report = Mock(reported_by_id=None)
        self.assertFalse(
            permission.has_object_permission(Mock(user=make_user(2)), None, old_report)
        )
        self.assertTrue(
            permission.has_object_permission(
                Mock(user=make_user(3, is_superuser=True)), None, old_report
            )
        )

    # --- My reports ---------------------------------------------------------

    def test_my_reports_requires_login(self):
        view = LostItemViewSet()
        view.action = "mine"
        self.assertIsInstance(view.get_permissions()[0], IsAuthenticated)


class PhotoUploadTests(SimpleTestCase):
    """User story: Photo Uploads.

    As a student, I want to upload a photo of my lost item, so that others can
    identify it more easily.
    """

    JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 64
    PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64
    WEBP = b"RIFF\x00\x00\x00\x00WEBPVP8 " + b"\x00" * 64

    def upload(self, data, name="photo.jpg", content_type="image/jpeg"):
        return SimpleUploadedFile(name, data, content_type=content_type)

    # --- Accepting and rejecting files --------------------------------------

    def test_jpeg_png_and_webp_are_accepted(self):
        for data, expected in (
            (self.JPEG, "image/jpeg"),
            (self.PNG, "image/png"),
            (self.WEBP, "image/webp"),
        ):
            photo = ItemSerializer().validate_photo(self.upload(data))
            self.assertEqual(photo["content_type"], expected)
            self.assertEqual(photo["data"], data)

    def test_non_images_are_rejected_even_if_renamed(self):
        fakes = [
            b"<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>",
            b"<html><script>alert(1)</script></html>",
            b"GIF89a" + b"\x00" * 20,
            b"just some text",
        ]
        for data in fakes:
            with self.assertRaises(serializers.ValidationError):
                ItemSerializer().validate_photo(self.upload(data, name="cat.jpg"))

    def test_photos_over_the_size_limit_are_rejected(self):
        too_big = self.JPEG + b"\x00" * MAX_PHOTO_BYTES
        with self.assertRaises(serializers.ValidationError):
            LostItemSerializer().validate_photo(self.upload(too_big))

    # --- Saving -----------------------------------------------------------------

    def test_validated_photo_is_saved_into_the_item_fields(self):
        validated = {"title": "Keys", "photo": {"data": self.PNG, "content_type": "image/png"}}
        move_photo_into(validated)
        self.assertEqual(validated["photo"], self.PNG)
        self.assertEqual(validated["photo_content_type"], "image/png")

    def test_reports_without_a_photo_still_work(self):
        validated = {"title": "Keys"}
        move_photo_into(validated)
        self.assertEqual(validated, {"title": "Keys"})
        self.assertFalse(LostItemSerializer().fields["photo"].required)

    # --- Showing photos ---------------------------------------------------------

    def test_photo_bytes_are_never_included_in_responses(self):
        for serializer in (ItemSerializer(), LostItemSerializer(), StaffItemSerializer()):
            self.assertTrue(serializer.fields["photo"].write_only)
            self.assertNotIn("photo_content_type", serializer.fields)
            self.assertNotIn("photo_version", serializer.fields)

    def test_photo_url_points_to_the_photo_endpoint(self):
        request = RequestFactory().get("/api/lost-items/")
        item = Mock(pk="abc123", photo_content_type="image/jpeg", photo_version="v1")
        serializer = LostItemSerializer(
            context={"request": request, "view": Mock(basename="lost-items")}
        )
        self.assertEqual(
            serializer.get_photo_url(item),
            "http://testserver/api/lost-items/abc123/photo/?v=v1",
        )

    def test_replacing_a_photo_changes_its_url(self):
        # A new photo_url makes browsers show the new photo right away
        # instead of a cached copy of the old one.
        first = {"photo": {"data": self.PNG, "content_type": "image/png"}}
        second = {"photo": {"data": self.JPEG, "content_type": "image/jpeg"}}
        move_photo_into(first)
        move_photo_into(second)
        self.assertTrue(first["photo_version"])
        self.assertNotEqual(first["photo_version"], second["photo_version"])

        request = RequestFactory().get("/api/lost-items/")
        serializer = LostItemSerializer(
            context={"request": request, "view": Mock(basename="lost-items")}
        )
        urls = {
            serializer.get_photo_url(
                Mock(pk="abc123", photo_content_type="image/png", photo_version=data["photo_version"])
            )
            for data in (first, second)
        }
        self.assertEqual(len(urls), 2)

    def test_photo_url_is_empty_when_there_is_no_photo(self):
        item = Mock(pk="abc123", photo_content_type="")
        serializer = ItemSerializer(
            context={"request": RequestFactory().get("/"), "view": Mock(basename="inventory")}
        )
        self.assertIsNone(serializer.get_photo_url(item))

    def test_photo_endpoint_serves_image_safely(self):
        response = photo_response(Mock(photo=self.PNG, photo_content_type="image/png"))
        self.assertEqual(response["Content-Type"], "image/png")
        self.assertEqual(response["X-Content-Type-Options"], "nosniff")
        self.assertEqual(response.content, self.PNG)

    def test_photo_endpoint_404s_without_a_photo(self):
        with self.assertRaises(Http404):
            photo_response(Mock(photo=None, photo_content_type=""))

    def test_photos_are_public_like_the_reports(self):
        for viewset in (LostItemViewSet, InventoryViewSet):
            view = viewset()
            view.action = "photo"
            self.assertIsInstance(view.get_permissions()[0], AllowAny)


class ReportManagementTests(SimpleTestCase):
    """User story: Report Management.

    As a student, I want to edit or close my lost item report, so that I can
    keep my information updated if I find my item.
    """

    def test_owner_can_edit_and_close_but_others_cannot(self):
        permission = IsOwnerOrSuperUser()
        report = Mock(reported_by_id=1)
        cases = [
            (make_user(1), True),                               # owner
            (make_user(2), False),                              # another student
            (make_user(3, is_superuser=True), True),            # staff
            (make_user(None, is_authenticated=False), False),   # logged out
        ]
        for user, allowed in cases:
            self.assertEqual(
                permission.has_object_permission(Mock(user=user), None, report),
                allowed,
            )

    def test_edit_and_close_require_login_and_ownership(self):
        for action in ("update", "partial_update", "close"):
            view = LostItemViewSet()
            view.action = action
            permissions = view.get_permissions()
            self.assertIsInstance(permissions[0], IsAuthenticated)
            self.assertIsInstance(permissions[1], IsOwnerOrSuperUser)

    def test_closing_a_report_marks_it_returned(self):
        item = Mock(status="lost")
        LostItemViewSet.mark_as_closed(item)
        self.assertEqual(item.status, "returned")
        item.mark_resolved.assert_called_once_with("owner")
        item.save.assert_called_once_with(
            update_fields=["status", "resolved_at", "resolved_via"]
        )

    def test_closed_reports_leave_the_lost_list(self):
        # The lost-items list (and My Reports) only include open reports.
        query = str(LostItemViewSet.queryset.query.where)
        self.assertIn("lost", query)

    def test_editable_fields_are_the_report_details(self):
        fields = LostItemSerializer().fields
        for name in ("title", "description", "category", "color", "location", "date", "photo"):
            self.assertFalse(fields[name].read_only, name)
        # Status can't be changed by editing; closing uses its own action.
        self.assertNotIn("status", fields)

    def test_my_reports_requires_login(self):
        view = LostItemViewSet()
        view.action = "mine"
        self.assertIsInstance(view.get_permissions()[0], IsAuthenticated)




class ItemRecoveryConfirmationTests(SimpleTestCase):
    """User story: Item Recovery Confirmation.

    As a student, I want to mark my item as recovered, so that others know it
    is no longer missing.
    """

    def test_marking_recovered_closes_the_owners_report(self):
        item = Mock(status="lost")
        view = LostItemViewSet()
        view.get_object = Mock(return_value=item)
        view.get_serializer = Mock(return_value=Mock(data={"id": "1"}))

        response = view.close(Mock())

        # get_object runs the owner-or-superuser check and only finds open
        # lost reports, so nobody can mark someone else's item as recovered.
        view.get_object.assert_called_once_with()
        self.assertEqual(item.status, "returned")
        item.mark_resolved.assert_called_once_with("owner")
        item.save.assert_called_once_with(
            update_fields=["status", "resolved_at", "resolved_via"]
        )
        self.assertEqual(response.data, {"id": "1"})

    def test_only_logged_in_owners_can_mark_recovered(self):
        view = LostItemViewSet()
        view.action = "close"
        permissions = view.get_permissions()
        self.assertIsInstance(permissions[0], IsAuthenticated)
        self.assertIsInstance(permissions[1], IsOwnerOrSuperUser)

    @patch("items.views.Item.objects.filter")
    def test_recovered_items_are_no_longer_listed_as_missing(self, filter_items):
        # The public Lost Items list only shows open reports...
        where = str(LostItemViewSet.queryset.query.where)
        self.assertIn("lost", where)
        self.assertNotIn("returned", where)

        # ...and My Reports drops recovered ones too.
        view = LostItemViewSet()
        view.request = Mock(user=make_user(7))
        view.get_serializer = Mock(return_value=Mock(data=[]))
        view.mine(view.request)
        self.assertNotIn("returned", filter_items.call_args.kwargs["status__in"])


class RecentlyResolvedTests(SimpleTestCase):
    """Recently Resolved tab: items that made it back to their owners."""

    def test_mark_resolved_records_when_and_how(self):
        item = Item(title="Water bottle", status="lost")
        before = djtimezone.now()

        item.mark_resolved("owner")

        self.assertEqual(item.resolved_via, "owner")
        self.assertGreaterEqual(item.resolved_at, before)

    def test_anyone_can_view_resolved_items(self):
        view = resolve(reverse("resolved-items-list")).func
        self.assertEqual(view.cls, ResolvedItemViewSet)
        self.assertIsInstance(ResolvedItemViewSet().get_permissions()[0], AllowAny)

    def test_resolved_items_never_include_private_details(self):
        fields = set(ResolvedItemSerializer().fields)
        self.assertEqual(
            fields,
            {"id", "title", "category", "location", "date", "resolved_at", "resolved_via"},
        )

    def test_older_items_get_resolved_via_from_their_status(self):
        serializer = ResolvedItemSerializer()
        cases = [
            (Mock(resolved_via="pickup"), "pickup"),
            (Mock(resolved_via="", status="found", inventory_status="claimed"), "checkout"),
            (Mock(resolved_via="", status="returned", inventory_status="claimed"), "pickup"),
            (Mock(resolved_via="", status="returned", inventory_status="not_added"), "owner"),
        ]
        for item, expected in cases:
            with self.subTest(expected=expected):
                self.assertEqual(serializer.get_resolved_via(item), expected)

    def test_list_returns_stats_and_newest_first_results(self):
        queryset = MagicMock()
        queryset.filter.return_value.count.side_effect = [2, 5]
        queryset.count.return_value = 9
        queryset.__getitem__.return_value = ["newest", "older"]
        view = ResolvedItemViewSet()
        view.get_queryset = Mock(return_value=queryset)
        view.get_serializer = Mock(return_value=Mock(data=[{"id": "1"}]))

        response = ResolvedItemViewSet.list(view, Mock())

        self.assertEqual(
            response.data["stats"],
            {"this_week": 2, "last_30_days": 5, "total": 9},
        )
        self.assertEqual(response.data["results"], [{"id": "1"}])
        queryset.__getitem__.assert_called_once_with(slice(None, 50))
        view.get_serializer.assert_called_once_with(["newest", "older"], many=True)

    @patch("items.views.Item.objects.filter")
    def test_queryset_includes_returned_and_checked_out_items(self, filter_items):
        ResolvedItemViewSet().get_queryset()

        (condition,), _ = filter_items.call_args
        self.assertEqual(
            condition,
            Q(status="returned") | Q(status="found", inventory_status="claimed"),
        )
        filter_items.return_value.defer.return_value.order_by.assert_called_once_with(
            "-resolved_at", "-created_at"
        )


class BookmarkTests(SimpleTestCase):
    """Bookmark Item: save reports to revisit later on the Saved Items tab."""

    def test_bookmarks_require_login(self):
        view = resolve(reverse("bookmarks-list")).func
        self.assertEqual(view.cls, BookmarkViewSet)
        self.assertIsInstance(BookmarkViewSet().get_permissions()[0], IsAuthenticated)

    @patch("items.views.Bookmark.objects.filter")
    def test_users_only_see_their_own_bookmarks(self, filter_bookmarks):
        user = make_user(7)
        view = BookmarkViewSet()
        view.request = Mock(user=user)

        view.get_queryset()

        filter_bookmarks.assert_called_once_with(user=user)

    @patch("items.views.Bookmark.objects.get_or_create")
    def test_saving_records_the_status_at_save_time(self, get_or_create):
        user = make_user(7)
        item = Mock(status="lost")
        bookmark = Mock()
        get_or_create.return_value = (bookmark, True)
        serializer = Mock(validated_data={"item": item})
        view = BookmarkViewSet()
        view.get_serializer = Mock(side_effect=[serializer, Mock(data={"id": "b1"})])

        response = view.create(Mock(user=user, data={"item_id": "i1"}))

        get_or_create.assert_called_once_with(
            user=user, item=item, defaults={"saved_status": "lost"}
        )
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.data, {"id": "b1"})

    @patch("items.views.Bookmark.objects.get_or_create")
    def test_saving_twice_returns_the_existing_bookmark(self, get_or_create):
        get_or_create.return_value = (Mock(), False)
        view = BookmarkViewSet()
        view.get_serializer = Mock(
            side_effect=[Mock(validated_data={"item": Mock(status="found")}), Mock(data={})]
        )

        response = view.create(Mock(user=make_user(7), data={}))

        self.assertEqual(response.status_code, 200)

    def test_only_open_reports_can_be_saved(self):
        where = str(BookmarkSerializer().fields["item_id"].queryset.query.where)
        self.assertIn("lost", where)
        self.assertIn("found", where)
        self.assertNotIn("returned", where)

    def test_status_change_since_saving_is_flagged(self):
        serializer = BookmarkSerializer()
        cases = [
            ("lost", "lost", False),
            ("lost", "found", True),
            ("found", "returned", True),
            ("", "found", False),
        ]
        for saved, now, changed in cases:
            with self.subTest(saved=saved, now=now):
                bookmark = Mock(saved_status=saved, item=Mock(status=now))
                self.assertEqual(serializer.get_status_changed(bookmark), changed)

    def test_saved_items_never_include_private_details(self):
        fields = set(BookmarkedItemSerializer().fields)
        self.assertNotIn("reported_by", fields)
        self.assertNotIn("storage_location", fields)
        self.assertIn("status", fields)

    def test_resolved_saved_items_have_no_photo_url(self):
        serializer = BookmarkedItemSerializer(context={"request": RequestFactory().get("/")})
        item = Mock(status="returned", photo_content_type="image/jpeg")
        self.assertIsNone(serializer.get_photo_url(item))


# ---------------------------------------------------------------------------
# LLM feature tests. Claude is always mocked: these never call the real API.
# ---------------------------------------------------------------------------

def fake_claude(reply):
    """A stand-in Anthropic client whose reply text is `reply` (dict -> JSON)."""
    import json

    text = reply if isinstance(reply, str) else json.dumps(reply)
    client = Mock()
    client.messages.create.return_value = Mock(
        content=[Mock(type="thinking"), Mock(type="text", text=text)]
    )
    return client


def failing_claude(error):
    client = Mock()
    client.messages.create.side_effect = error
    return client


def fake_item(pk, title="Item", category="Electronics", item_date=date(2026, 11, 10), **extra):
    item = Mock(
        pk=pk,
        title=title,
        category=category,
        color=extra.get("color", "White"),
        location=extra.get("location", "Greenley Library"),
        description=extra.get("description", ""),
    )
    item.date = item_date
    return item


class AIMatchingTests(SimpleTestCase):
    """User story: AI Matching & Search (Epic 3)."""

    def setUp(self):
        self.lost = fake_item("lost1", "White AirPods", item_date=date(2026, 11, 5))
        self.earbuds = fake_item("f1", "White wireless earbuds")
        self.keys = fake_item("f2", "Car keys", category="Keys")

    def test_matches_are_returned_best_first(self):
        client = fake_claude({"matches": [
            {"id": "f2", "score": 45, "reason": "Different item but same place."},
            {"id": "f1", "score": 92, "reason": "White earbuds found in the library."},
        ]})

        matches, source = ai.suggest_matches(self.lost, [self.earbuds, self.keys], client=client)

        self.assertEqual(source, "ai")
        self.assertEqual([m["id"] for m in matches], ["f1", "f2"])

    def test_made_up_ids_and_weak_matches_are_dropped(self):
        client = fake_claude({"matches": [
            {"id": "not-a-real-item", "score": 99, "reason": "?"},
            {"id": "f2", "score": 10, "reason": "Unlikely."},
        ]})

        matches, source = ai.suggest_matches(self.lost, [self.earbuds, self.keys], client=client)

        self.assertEqual((matches, source), ([], "ai"))

    def test_uses_the_versioned_prompt_file(self):
        client = fake_claude({"matches": []})

        ai.suggest_matches(self.lost, [self.earbuds], client=client)

        system = client.messages.create.call_args.kwargs["system"]
        self.assertEqual(system, ai.load_prompt(ai.MATCH_PROMPT_VERSION))
        self.assertTrue(system)

    def test_same_category_items_are_sent_first(self):
        self.assertEqual(
            ai.pick_candidates(self.lost, [self.keys, self.earbuds]),
            [self.earbuds, self.keys],
        )

    def test_items_found_before_the_loss_are_skipped(self):
        old = fake_item("f3", "Earbuds", item_date=date(2026, 10, 1))

        self.assertEqual(ai.pick_candidates(self.lost, [old]), [])

    def test_no_found_items_means_no_api_call(self):
        client = fake_claude({"matches": []})

        self.assertEqual(ai.suggest_matches(self.lost, [], client=client), ([], "ai"))
        client.messages.create.assert_not_called()

    def test_reporter_details_are_never_sent_to_claude(self):
        self.assertEqual(
            set(ai.item_summary(self.lost)),
            {"id", "title", "category", "color", "location", "date", "description"},
        )

    def test_matches_require_the_report_owner(self):
        view = LostItemViewSet()
        view.action = "matches"
        permissions = view.get_permissions()

        self.assertIsInstance(permissions[0], IsAuthenticated)
        self.assertIsInstance(permissions[1], IsOwnerOrSuperUser)


class AIFallbackTests(SimpleTestCase):
    """Fallback Path: the app behaves safely when the AI call fails, times out,
    or returns invalid output. Matching switches to rule-based matching."""

    def setUp(self):
        self.lost = fake_item("lost1", "White AirPods", item_date=date(2026, 11, 5))
        self.earbuds = fake_item("f1", "AirPods case", color="White")
        self.laptop = fake_item("f2", "Dell laptop", color="Black", location="Lupton Hall")
        self.keys = fake_item("f3", "Car keys", category="Keys")
        self.found = [self.earbuds, self.laptop, self.keys]

    def assert_fallback_used(self, client):
        matches, source = ai.suggest_matches(self.lost, self.found, client=client)
        self.assertEqual(source, "fallback")
        # Rule-based: same category plus another detail. The AirPods case
        # matches; the black laptop in another building and the keys don't.
        self.assertEqual([m["id"] for m in matches], ["f1"])
        self.assertTrue(matches[0]["reason"].startswith("Basic match"))

    def test_api_error_uses_fallback(self):
        self.assert_fallback_used(failing_claude(RuntimeError("500 Internal Server Error")))

    def test_fallback_compares_description_and_date(self):
        lost = fake_item(
            "lost", "Water bottle", category="Water Bottles",
            description="Mountain sticker on lid", item_date=date(2026, 11, 5),
            location="Not sure",
        )
        found = fake_item(
            "found", "Flask", category="Water Bottles",
            description="Lid has a mountain sticker", item_date=date(2026, 11, 6),
            color="Blue", location="Lupton Hall",
        )
        found_before_loss = fake_item(
            "older", "Flask", category="Water Bottles",
            description=found.description, item_date=date(2026, 11, 4),
        )

        matches, source = ai.suggest_matches(
            lost, [found, found_before_loss], client=failing_claude(TimeoutError())
        )

        self.assertEqual(source, "fallback")
        self.assertEqual([match["id"] for match in matches], ["found"])
        self.assertIn("similar description", matches[0]["reason"])
        self.assertIn("found within three days", matches[0]["reason"])

    def test_timeout_uses_fallback(self):
        self.assert_fallback_used(failing_claude(TimeoutError("Request timed out")))

    def test_invalid_json_uses_fallback(self):
        self.assert_fallback_used(fake_claude("Sure! Here are the matches: f1"))

    def test_wrong_shape_uses_fallback(self):
        self.assert_fallback_used(fake_claude({"results": ["f1"]}))

    def test_non_numeric_score_uses_fallback(self):
        self.assert_fallback_used(
            fake_claude({"matches": [{"id": "f1", "score": "high", "reason": "x"}]})
        )

    def test_empty_reply_uses_fallback(self):
        client = Mock()
        client.messages.create.return_value = Mock(content=[])
        self.assert_fallback_used(client)

    @patch.dict("os.environ", {"ANTHROPIC_API_KEY": ""})
    def test_missing_api_key_uses_fallback(self):
        matches, source = ai.suggest_matches(self.lost, self.found)
        self.assertEqual(source, "fallback")
        self.assertEqual([m["id"] for m in matches], ["f1"])

    def test_api_error_details_are_not_shown_to_users(self):
        client = failing_claude(RuntimeError("secret internal detail"))
        with self.assertRaises(ai.AIUnavailable) as caught:
            ai.ask_claude_for_json(client, system="s", content="c", schema={})
        self.assertNotIn("secret", str(caught.exception))

    def test_photo_description_failure_leaves_form_unchanged(self):
        # The view turns AIUnavailable into HTTP 503; nothing is pre-filled.
        for client in (
            failing_claude(TimeoutError("timed out")),
            fake_claude("not json"),
            fake_claude({"title": "", "category": "Keys", "color": "Red", "description": ""}),
        ):
            with self.assertRaises(ai.AIUnavailable):
                ai.describe_photo(b"x", "image/jpeg", client=client)


class ItemDescriptionTests(SimpleTestCase):
    """User story: Item Descriptions (Epic 6)."""

    def test_photo_suggestion_fills_report_fields(self):
        client = fake_claude({
            "title": "Blue Hydro Flask",
            "category": "Water Bottles",
            "color": "Blue",
            "description": "32 oz bottle with a dent near the bottom.",
        })

        result = ai.describe_photo(b"\xff\xd8\xff fake jpeg", "image/jpeg", client=client)

        self.assertEqual(result["category"], "Water Bottles")
        self.assertEqual(result["color"], "Blue")
        image = client.messages.create.call_args.kwargs["messages"][0]["content"][0]
        self.assertEqual(image["source"]["media_type"], "image/jpeg")

    def test_unknown_category_is_left_blank(self):
        client = fake_claude({
            "title": "Thing", "category": "Spaceships", "color": "Blue", "description": "",
        })

        self.assertEqual(ai.describe_photo(b"x", "image/png", client=client)["category"], "")

    def test_categories_match_the_report_forms(self):
        self.assertEqual(ai.DESCRIBE_SCHEMA["properties"]["category"]["enum"], ai.ITEM_CATEGORIES)

    def test_describe_photo_requires_login(self):
        from items.views import describe_photo

        self.assertIn(IsAuthenticated, describe_photo.cls.permission_classes)
