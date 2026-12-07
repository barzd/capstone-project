from collections import Counter

from rest_framework.decorators import api_view, permission_classes
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from .fraud import load_review_flags
from .models import Item


def _top_rows(counts, labels):
    keys = sorted(counts, key=lambda key: (-counts[key], key))[:5]
    return [(labels[key], counts[key]) for key in keys]


def _count_label(counts, labels, value):
    name = " ".join((value or "").split())
    if name and name.casefold() not in {"not sure", "unknown"}:
        key = name.casefold()
        labels.setdefault(key, name)
        counts[key] += 1


def summarize_reports(rows):
    lost_categories, locations = Counter(), Counter()
    category_labels, location_labels = {}, {}
    report_count = recovered_count = timed_recoveries = 0
    recovery_hours = 0

    for status, inventory_status, resolved_via, category, location, created_at, resolved_at in rows:
        report_count += 1
        _count_label(locations, location_labels, (location or "").split(" - ", 1)[0])
        if status == "lost" or (status == "returned" and resolved_via == "owner"):
            _count_label(lost_categories, category_labels, category)

        if status == "returned" or (status == "found" and inventory_status == "claimed"):
            recovered_count += 1
            if created_at and resolved_at and resolved_at >= created_at:
                timed_recoveries += 1
                recovery_hours += (resolved_at - created_at).total_seconds() / 3600

    return {
        "report_count": report_count,
        "recovered_count": recovered_count,
        "recovery_rate": recovered_count / report_count * 100 if report_count else None,
        "average_hours": recovery_hours / timed_recoveries if timed_recoveries else None,
        "timed_recoveries": timed_recoveries,
        "lost_categories": _top_rows(lost_categories, category_labels),
        "locations": _top_rows(locations, location_labels),
    }


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def staff_analytics(request):
    user = request.user
    if not (user.is_active and user.is_staff and user.is_superuser):
        raise PermissionDenied

    rows = Item.objects.values_list(
        "status", "inventory_status", "resolved_via", "category", "location",
        "created_at", "resolved_at",
    ).iterator()
    response = Response({**summarize_reports(rows), **load_review_flags()})
    response["Cache-Control"] = "private, no-store"
    return response
