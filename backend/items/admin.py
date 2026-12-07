from django.contrib import admin
from django.utils import timezone

from .models import ItemClaim


@admin.register(ItemClaim)
class ItemClaimAdmin(admin.ModelAdmin):
    list_display = ("item_title", "claimed_by", "status", "submitted_at", "reviewed_at")
    list_filter = ("status",)
    readonly_fields = ("item_identifier", "item_title", "reviewed_at", "reviewed_by")
    autocomplete_fields = ("claimed_by",)

    def has_module_permission(self, request):
        return request.user.is_superuser

    def has_view_permission(self, request, obj=None):
        return request.user.is_superuser

    def has_add_permission(self, request):
        return request.user.is_superuser

    def has_change_permission(self, request, obj=None):
        return request.user.is_superuser

    def has_delete_permission(self, request, obj=None):
        return False

    def get_readonly_fields(self, request, obj=None):
        if obj:
            return (*self.readonly_fields, "item", "claimed_by")
        return self.readonly_fields

    def get_form(self, request, obj=None, **kwargs):
        form = super().get_form(request, obj, **kwargs)
        if obj is None:
            form.base_fields["item"].required = True
        return form

    def save_model(self, request, obj, form, change):
        if not change:
            obj.item_identifier = str(obj.item_id)
            obj.item_title = obj.item.title
        if "status" in form.changed_data:
            obj.reviewed_at = None if obj.status == "pending" else timezone.now()
            obj.reviewed_by = None if obj.status == "pending" else request.user
        super().save_model(request, obj, form, change)
