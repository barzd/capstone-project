from datetime import datetime, timezone
from unittest.mock import Mock, patch

from bson import ObjectId
from django.test import SimpleTestCase
from django.urls import resolve, reverse
from rest_framework.test import APIRequestFactory, force_authenticate

from . import ai
from .models import StaffChatMessage


class StaffChatTests(SimpleTestCase):
    factory = APIRequestFactory()

    def call(self, name, method="get", user=None, data=None, **kwargs):
        path = reverse(name, kwargs=kwargs)
        match = resolve(path)
        request = (
            self.factory.post(path, data, format="json") if method == "post"
            else self.factory.get(path)
        )
        if user is not None:
            force_authenticate(request, user=user)
        return match.func(request, **match.kwargs)

    @patch("items.chat.StaffChatMessage.objects.filter")
    def test_student_history_is_scoped_to_their_account(self, filter_messages):
        self.assertIn(self.call("student-chat").status_code, (401, 403))
        filter_messages.assert_not_called()

        student = Mock(is_authenticated=True)
        filter_messages.return_value = []
        response = self.call("student-chat", user=student)

        self.assertEqual(response.data, [])
        self.assertIn("no-store", response["Cache-Control"])
        filter_messages.assert_called_once_with(owner=student)

    @patch("items.chat.get_object_or_404")
    def test_regular_accounts_cannot_open_the_staff_inbox_or_reply(self, find_owner):
        user = Mock(is_authenticated=True, is_active=True, is_staff=True, is_superuser=False)
        self.assertEqual(self.call("staff-chat-inbox", user=user).status_code, 403)
        response = self.call(
            "staff-chat-thread", method="post", user=user,
            data={"text": "Unauthorized reply"}, owner_id=str(ObjectId()),
        )
        self.assertEqual(response.status_code, 403)
        find_owner.assert_not_called()

    @patch("items.chat.StaffChatMessage._default_manager.create")
    def test_student_cannot_spoof_sender_role_or_change_the_thread(self, create):
        user = Mock(is_authenticated=True)
        create.return_value = StaffChatMessage(
            id=ObjectId(), text="Hello", from_staff=False,
            created_at=datetime(2026, 12, 7, tzinfo=timezone.utc),
        )
        response = self.call(
            "student-chat", method="post", user=user,
            data={"text": " Hello ", "from_staff": True, "owner": "another-account"},
        )

        self.assertEqual(response.status_code, 201)
        self.assertFalse(response.data["from_staff"])
        self.assertNotIn("owner", response.data)
        create.assert_called_once_with(owner=user, sender=user, text="Hello", from_staff=False)

    @patch("items.chat.get_object_or_404")
    @patch("items.chat.StaffChatMessage.objects.filter")
    @patch("items.chat.StaffChatMessage._default_manager.create")
    def test_staff_can_reply_only_to_an_existing_thread(self, create, filter_messages, find_owner):
        staff = Mock(is_authenticated=True, is_active=True, is_staff=True, is_superuser=True)
        owner = find_owner.return_value
        owner_id = str(ObjectId())
        filter_messages.return_value.exists.return_value = False
        response = self.call(
            "staff-chat-thread", method="post", user=staff,
            data={"text": "We can help"}, owner_id=owner_id,
        )
        self.assertEqual(response.status_code, 404)
        create.assert_not_called()

        filter_messages.return_value.exists.return_value = True
        create.return_value = StaffChatMessage(id=ObjectId(), text="We can help", from_staff=True)
        response = self.call(
            "staff-chat-thread", method="post", user=staff,
            data={"text": "We can help", "from_staff": False}, owner_id=owner_id,
        )

        self.assertEqual(response.status_code, 201)
        self.assertTrue(response.data["from_staff"])
        filter_messages.assert_called_with(owner=owner)
        create.assert_called_once_with(owner=owner, sender=staff, text="We can help", from_staff=True)

    @patch("items.chat_help.ai.get_client", side_effect=ai.AIUnavailable)
    def test_chat_help_requires_sign_in_and_has_a_builtin_fallback(self, get_client):
        data = {"question": "How do I schedule a pickup?"}
        self.assertIn(self.call("chat-help", method="post", data=data).status_code, (401, 403))
        get_client.assert_not_called()

        user = Mock(is_authenticated=True, pk=ObjectId())
        response = self.call("chat-help", method="post", user=user, data=data)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["source"], "guide")
        self.assertEqual(response.data["action"], "schedule-pickup")

    @patch("items.chat_help.ai.get_client")
    @patch("items.chat_help.ai.ask_claude_for_json")
    def test_chat_help_sends_only_the_question_and_filters_unknown_actions(self, ask_claude, get_client):
        ask_claude.return_value = {"answer": "Open the Campus Map.", "action": "campus-map"}
        user = Mock(is_authenticated=True, pk=ObjectId())
        data = {"question": "Where is the campus map?", "messages": ["Private thread"]}
        response = self.call("chat-help", method="post", user=user, data=data)

        self.assertEqual(response.data["source"], "ai")
        self.assertEqual(response.data["action"], "campus-map")
        self.assertEqual(ask_claude.call_args.kwargs["content"], data["question"])
        self.assertNotIn("Private thread", ask_claude.call_args.kwargs["system"])

        ask_claude.return_value["action"] = "https://example.com"
        response = self.call("chat-help", method="post", user=user, data=data)
        self.assertEqual(response.data["source"], "guide")
        self.assertEqual(response.data["action"], "campus-map")
