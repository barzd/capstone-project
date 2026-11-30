from datetime import date
from unittest.mock import Mock, patch

from django.core.files.uploadedfile import SimpleUploadedFile
from django.http import Http404
from django.test import RequestFactory, SimpleTestCase
from django.urls import resolve, reverse
from rest_framework import serializers
from rest_framework.exceptions import ValidationError
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.test import APIRequestFactory, force_authenticate

from items.models import Item
from items.photos import MAX_PHOTO_BYTES, move_photo_into, photo_response
from items.serializers import (
    CheckoutItemInfoSerializer,
    ItemCheckoutCreateSerializer,
    ItemSerializer,
    LostItemSerializer,
    StaffItemCheckoutSerializer,
    StaffItemSerializer,
)
from items.views import (
    InventoryViewSet,
    ItemCheckoutViewSet,
    IsOwnerOrSuperUser,
    IsSuperUser,
    LostItemViewSet,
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
    def test_public_checkout_submission_and_staff_only_log(self):
        create_view = ItemCheckoutViewSet()
        create_view.action = "create"
        self.assertIsInstance(create_view.get_permissions()[0], AllowAny)

        for action in ("list", "destroy"):
            staff_view = ItemCheckoutViewSet()
            staff_view.action = action
            self.assertIsInstance(staff_view.get_permissions()[0], IsSuperUser)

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

    @patch("items.views.ItemCheckoutReceiptSerializer")
    def test_checkout_records_item_snapshot_and_marks_item_claimed(self, receipt):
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
        item.save.assert_called_once_with(update_fields=["inventory_status"])
        self.assertEqual(item.inventory_status, "claimed")
        serializer.save.assert_called_once_with(
            item_identifier="item-123",
            item_title="Blue water bottle",
        )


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
        item.save.assert_called_once_with(update_fields=["status"])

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

