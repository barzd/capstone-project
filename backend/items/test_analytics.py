from datetime import datetime, timedelta, timezone
from unittest.mock import Mock, patch

from django.contrib import admin
from django.test import SimpleTestCase
from django.urls import resolve, reverse
from rest_framework.test import APIRequestFactory, force_authenticate

from config.serializers import MongoUserDetailsSerializer
from items.admin import ItemClaimAdmin
from items.analytics import summarize_reports
from items.fraud import summarize_review_flags
from items.models import ItemClaim


class AnalyticsTests(SimpleTestCase):
    @patch("items.admin.timezone.now")
    def test_admin_records_failed_verification(self, now):
        now.return_value = datetime(2026, 12, 1, tzinfo=timezone.utc)
        request = Mock()
        claim = Mock(item_id="item-1", item=Mock(title="Keys"), status="rejected")
        form = Mock(changed_data=["status"])

        ItemClaimAdmin(ItemClaim, admin.site).save_model(request, claim, form, change=False)

        self.assertEqual(claim.item_identifier, "item-1")
        self.assertEqual(claim.item_title, "Keys")
        self.assertEqual(claim.reviewed_at, now.return_value)
        self.assertEqual(claim.reviewed_by, request.user)
        claim.save.assert_called_once_with()

    def test_review_flags_count_distinct_claimants_and_thresholds(self):
        flags = summarize_review_flags(
            [("item-1", "Keys", 1), ("item-2", "Bag", 2)],
            [("item-1", "Keys", 1), ("item-1", "Keys", 3), ("item-2", "Bag", 2)],
            [1, 1, 1, 2, 2],
            [3] * 5 + [2] * 4,
        )

        self.assertEqual(flags["competing_claims"], [("item-1", "Keys", 2)])
        self.assertEqual(flags["failed_verifications"], [("1", 3)])
        self.assertEqual(flags["report_bursts"], [("3", 5)])

    def test_account_details_expose_staff_access_as_read_only(self):
        serializer = MongoUserDetailsSerializer()
        field = serializer.fields["can_access_staff"]
        user = Mock(is_active=True, is_staff=True, is_superuser=False)
        self.assertTrue(field.read_only)
        self.assertFalse(field.to_representation(user))
        user.is_superuser = True
        self.assertTrue(field.to_representation(user))
        user.is_active = False
        self.assertFalse(field.to_representation(user))

    def test_summary_uses_recorded_recovery_times_and_groups_locations(self):
        start = datetime(2026, 12, 1, tzinfo=timezone.utc)
        result = summarize_reports([
            ("lost", "not_added", "", "Keys", "Greenley Hall - Room 2", start, None),
            ("returned", "not_added", "owner", "keys", "greenley hall - Floor 1",
             start, start + timedelta(hours=12)),
            ("found", "claimed", "checkout", "Electronics", "Laffin Hall",
             start, start + timedelta(hours=36)),
            ("returned", "claimed", "", "Clothing", "Not sure", start, None),
        ])

        self.assertEqual(result["recovery_rate"], 75)
        self.assertEqual(result["average_hours"], 24)
        self.assertEqual(result["timed_recoveries"], 2)
        self.assertEqual(result["lost_categories"], [("Keys", 2)])
        self.assertEqual(result["locations"], [("Greenley Hall", 2), ("Laffin Hall", 1)])

    @patch("items.analytics.load_review_flags", return_value={"competing_claims": []})
    @patch("items.analytics.Item.objects.values_list")
    def test_analytics_api_requires_admin_and_returns_private_data(self, values_list, load_flags):
        url = reverse("staff-analytics")
        view = resolve(url).func
        factory = APIRequestFactory()
        self.assertIn(view(factory.get(url)).status_code, (401, 403))

        request = factory.get(url)
        user = Mock(is_active=True, is_authenticated=True, is_staff=True, is_superuser=False)
        force_authenticate(request, user=user)
        self.assertEqual(view(request).status_code, 403)
        values_list.assert_not_called()
        load_flags.assert_not_called()

        user.is_superuser = True
        request = factory.get(url)
        force_authenticate(request, user=user)
        values_list.return_value.iterator.return_value = iter(())
        response = view(request)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["report_count"], 0)
        self.assertIsNone(response.data["recovery_rate"])
        self.assertEqual(response.data["competing_claims"], [])
        self.assertEqual(response["Cache-Control"], "private, no-store")
