"""
URL configuration for config project.

The `urlpatterns` list routes URLs to views. For more information please see:
    https://docs.djangoproject.com/en/6.0/topics/http/urls/
Examples:
Function views
    1. Add an import:  from my_app import views
    2. Add a URL to urlpatterns:  path('', views.home, name='home')
Class-based views
    1. Add an import:  from other_app.views import Home
    2. Add a URL to urlpatterns:  path('', Home.as_view(), name='home')
Including another URLconf
    1. Import the include() function: from django.urls import include, path
    2. Add a URL to urlpatterns:  path('blog/', include('blog.urls'))
"""

from django.contrib import admin
from django.urls import include, path
from rest_framework.routers import DefaultRouter
from config.views import csrf_token, inventory_return
from items.analytics import staff_analytics
from items.chat import staff_chat_inbox, staff_chat_thread, student_chat
from items.chat_help import chat_help
from items.passports import ItemPassportViewSet
from items.views import (
    BookmarkViewSet,
    InventoryViewSet,
    ItemCheckoutViewSet,
    LostItemViewSet,
    PickupAppointmentViewSet,
    ResolvedItemViewSet,
    describe_photo,
)
from . import password_reset, reset_pages

router = DefaultRouter()
router.register("lost-items", LostItemViewSet, basename="lost-items")
router.register("inventory", InventoryViewSet, basename="inventory")
router.register("checkouts", ItemCheckoutViewSet, basename="checkouts")
router.register("resolved-items", ResolvedItemViewSet, basename="resolved-items")
router.register("bookmarks", BookmarkViewSet, basename="bookmarks")
router.register("item-passports", ItemPassportViewSet, basename="item-passports")
router.register(
    "pickup-appointments",
    PickupAppointmentViewSet,
    basename="pickup-appointments",
)

urlpatterns = [
    path("inventory-return/", inventory_return, name="inventory-return"),
    path("admin/", admin.site.urls),

    path("accounts/", include("allauth.urls")),
    path("api/", include(router.urls)),
    path("api/staff/analytics/", staff_analytics, name="staff-analytics"),
    path("api/staff-chat/", student_chat, name="student-chat"),
    path("api/staff-chat/help/", chat_help, name="chat-help"),
    path("api/staff/chat/", staff_chat_inbox, name="staff-chat-inbox"),
    path("api/staff/chat/<str:owner_id>/", staff_chat_thread, name="staff-chat-thread"),

    path("api/ai/describe-photo/", describe_photo, name="ai-describe-photo"),
    path("api/auth/csrf/", csrf_token, name="csrf-token"),
    path("api/auth/", include("dj_rest_auth.urls")),
    path("api/auth/registration/", include("dj_rest_auth.registration.urls")),

    # Forgot password API
    path("api/forgot-password/", password_reset.forgot_password, name="forgot_password"),
    path("api/reset-password/", password_reset.reset_password, name="reset_password"),

    # Password reset pages
    path("forgot-password/", reset_pages.forgot_page, name="forgot_page"),
    path("reset-password/", reset_pages.reset_page, name="reset_page"),
]
