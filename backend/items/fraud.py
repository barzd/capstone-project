from collections import Counter, defaultdict
from datetime import timedelta

from django.utils import timezone

from .models import Item, ItemClaim, PickupAppointment


def summarize_review_flags(claims, pickups, rejected_claims, reports):
    claimants = defaultdict(set)
    item_titles = {}
    for attempts in (claims, pickups):
        for item_id, title, user_id in attempts:
            claimants[item_id].add(user_id)
            item_titles[item_id] = title

    def repeated_accounts(rows, minimum):
        counts = Counter(str(user_id) for user_id in rows)
        return [
            (user_id, count)
            for user_id, count in sorted(counts.items(), key=lambda pair: (-pair[1], pair[0]))
            if count >= minimum
        ]

    return {
        "competing_claims": [
            (item_id, item_titles[item_id], len(users))
            for item_id, users in sorted(claimants.items(), key=lambda pair: (-len(pair[1]), pair[0]))
            if len(users) >= 2
        ],
        "failed_verifications": repeated_accounts(rejected_claims, 3),
        "report_bursts": repeated_accounts(reports, 5),
    }


def load_review_flags():
    now = timezone.now()
    week_ago = now - timedelta(days=7)
    day_ago = now - timedelta(days=1)
    claims = ItemClaim.objects.filter(submitted_at__gte=week_ago).values_list(
        "item_identifier", "item_title", "claimed_by_id",
    )
    pickups = PickupAppointment.objects.filter(created_at__gte=week_ago).values_list(
        "item_identifier", "item_title", "scheduled_by_id",
    )
    rejected_claims = ItemClaim.objects.filter(
        status="rejected", reviewed_at__gte=day_ago,
    ).values_list("claimed_by_id", flat=True)
    reports = Item.objects.filter(
        created_at__gte=day_ago, reported_by__isnull=False,
    ).values_list("reported_by_id", flat=True)
    return summarize_review_flags(
        claims.iterator(), pickups.iterator(), rejected_claims.iterator(), reports.iterator(),
    )
