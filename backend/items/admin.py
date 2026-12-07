from django.contrib import admin
from django.core.exceptions import PermissionDenied
from django.template.response import TemplateResponse

from .analytics import summarize_reports
from .models import Item


admin.site.index_template = "items/admin_index.html"


def analytics_dashboard(request):
    if not request.user.is_superuser:
        raise PermissionDenied

    rows = Item.objects.values_list(
        "status", "inventory_status", "resolved_via", "category", "location",
        "created_at", "resolved_at",
    ).iterator()
    return TemplateResponse(request, "items/admin_analytics.html", {
        **admin.site.each_context(request),
        **summarize_reports(rows),
        "title": "Lost & Found Analytics",
    })
