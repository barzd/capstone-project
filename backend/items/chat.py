from django.contrib.auth import get_user_model
from django.db.models import Max
from django.views.decorators.cache import never_cache
from rest_framework import serializers, status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.exceptions import NotFound
from rest_framework.generics import get_object_or_404
from rest_framework.permissions import BasePermission, IsAuthenticated
from rest_framework.response import Response

from .models import StaffChatMessage


class StaffChatAccess(BasePermission):
    def has_permission(self, request, view):
        user = request.user
        return user.is_authenticated and user.is_active and user.is_staff and user.is_superuser


class ChatMessageSerializer(serializers.ModelSerializer):
    id = serializers.CharField(read_only=True)

    class Meta:
        model = StaffChatMessage
        fields = ["id", "text", "from_staff", "created_at"]
        read_only_fields = ["from_staff", "created_at"]


def _thread_response(request, owner, *, from_staff=False):
    if from_staff or request.method == "GET":
        messages = StaffChatMessage.objects.filter(owner=owner)
        if from_staff and not messages.exists():
            raise NotFound("That conversation could not be found.")
        if request.method == "GET":
            return Response(ChatMessageSerializer(messages, many=True).data)

    serializer = ChatMessageSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    serializer.save(owner=owner, sender=request.user, from_staff=from_staff)
    return Response(serializer.data, status=status.HTTP_201_CREATED)


@never_cache
@api_view(["GET", "POST"])
@permission_classes([IsAuthenticated])
def student_chat(request):
    return _thread_response(request, request.user)


@never_cache
@api_view(["GET"])
@permission_classes([StaffChatAccess])
def staff_chat_inbox(request):
    threads = list(
        StaffChatMessage.objects.order_by().values("owner_id")
        .annotate(last_message_at=Max("created_at"))
        .order_by("-last_message_at", "owner_id")
    )
    owners = get_user_model().objects.in_bulk([thread["owner_id"] for thread in threads])
    return Response([
        {
            "id": str(thread["owner_id"]),
            "username": owners[thread["owner_id"]].get_username(),
            "last_message_at": thread["last_message_at"],
        }
        for thread in threads if thread["owner_id"] in owners
    ])


@never_cache
@api_view(["GET", "POST"])
@permission_classes([StaffChatAccess])
def staff_chat_thread(request, owner_id):
    owner = get_object_or_404(get_user_model(), pk=owner_id)
    return _thread_response(request, owner, from_staff=True)
