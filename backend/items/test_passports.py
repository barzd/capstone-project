from unittest.mock import Mock, patch

from bson import ObjectId
from django.db.models import QuerySet
from django.test import SimpleTestCase
from django.urls import resolve, reverse
from rest_framework.test import APIRequestFactory, force_authenticate

from .models import ItemPassport


class ItemPassportTests(SimpleTestCase):
    factory = APIRequestFactory()

    @patch("items.passports.ItemPassport.objects.filter")
    def test_list_requires_authentication_and_only_queries_the_owner(self, filter_items):
        url = reverse("item-passports-list")
        view = resolve(url).func
        self.assertIn(view(self.factory.get(url)).status_code, (401, 403))
        filter_items.assert_not_called()

        user = Mock(is_authenticated=True)
        request = self.factory.get(url)
        force_authenticate(request, user=user)
        filter_items.return_value = []
        response = view(request)

        filter_items.assert_called_once_with(owner=user)
        self.assertEqual(response.data, [])
        self.assertIn("no-store", response["Cache-Control"])

    @patch("items.passports.ItemPassport.objects.filter")
    def test_other_accounts_entries_cannot_be_read_edited_or_deleted(self, filter_items):
        url = reverse("item-passports-detail", args=[str(ObjectId())])
        match = resolve(url)
        queryset = Mock(spec=QuerySet, model=ItemPassport)
        filter_items.return_value = queryset
        queryset.get.side_effect = ItemPassport.DoesNotExist

        for method in (self.factory.get, self.factory.patch, self.factory.delete):
            with self.subTest(method=method.__name__):
                user = Mock(is_authenticated=True, is_superuser=True)
                request = method(url)
                force_authenticate(request, user=user)
                response = match.func(request, **match.kwargs)
                self.assertEqual(response.status_code, 404)
                filter_items.assert_called_with(owner=user)

    @patch("items.passports.ItemPassport._default_manager.create")
    def test_registration_uses_the_session_owner(self, create_item):
        url = reverse("item-passports-list")
        user = Mock(is_authenticated=True)
        create_item.return_value = ItemPassport(id=ObjectId(), name="Laptop")
        request = self.factory.post(url, {"name": "Laptop", "owner": "someone else"}, format="json")
        force_authenticate(request, user=user)

        response = resolve(url).func(request)

        self.assertEqual(response.status_code, 201)
        self.assertNotIn("owner", response.data)
        create_item.assert_called_once_with(name="Laptop", owner=user)
