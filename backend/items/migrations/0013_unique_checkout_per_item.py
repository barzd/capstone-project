from django.db import migrations, models


def detach_duplicate_checkouts(apps, schema_editor):
    checkout = apps.get_model("items", "ItemCheckout")
    records = checkout.objects.using(schema_editor.connection.alias)
    linked = records.filter(item__isnull=False).order_by("recorded_at", "pk")
    seen = set()
    for pk, item_id in linked.values_list("pk", "item_id").iterator():
        if item_id in seen:
            # Keep the historical receipt and its item snapshot.
            records.filter(pk=pk).update(item=None)
        else:
            seen.add(item_id)


class Migration(migrations.Migration):
    dependencies = [("items", "0012_bookmark")]

    operations = [
        migrations.RunPython(detach_duplicate_checkouts, migrations.RunPython.noop),
        migrations.AddConstraint(
            model_name="itemcheckout",
            constraint=models.UniqueConstraint(
                fields=["item"],
                name="unique_checkout_per_linked_item",
            ),
        ),
    ]
