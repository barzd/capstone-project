from datetime import datetime, timedelta, timezone
from unittest.mock import Mock, patch

from django.core.exceptions import PermissionDenied
from django.test import RequestFactory, SimpleTestCase
from django.urls import resolve, reverse

from config.serializers import MongoUserDetailsSerializer
from items.analytics import summarize_reports


class AnalyticsTests(SimpleTestCase):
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

    @patch("items.admin.Item.objects.values_list")
    def test_dashboard_requires_superuser_and_renders_empty_data(self, values_list):
        url = reverse("admin-analytics")
        view = resolve(url).func
        request = RequestFactory().get(url)
        request.user = Mock(is_active=True, is_staff=True, is_superuser=False)
        with self.assertRaises(PermissionDenied):
            view(request)
        values_list.assert_not_called()

        request.user.is_superuser = True
        values_list.return_value.iterator.return_value = iter(())
        with patch("items.admin.admin.site.each_context", return_value={}):
            response = view(request).render()
        self.assertContains(response, "Lost &amp; Found Analytics", html=False)
        self.assertContains(response, "Unavailable", count=2)
