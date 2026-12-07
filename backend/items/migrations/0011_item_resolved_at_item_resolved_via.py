from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('items', '0010_pickupappointment_status'),
    ]

    operations = [
        migrations.AddField(
            model_name='item',
            name='resolved_at',
            field=models.DateTimeField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name='item',
            name='resolved_via',
            field=models.CharField(blank=True, choices=[('owner', 'Owner marked it recovered'), ('pickup', 'Picked up from Lost & Found'), ('checkout', 'Checked out at Lost & Found')], max_length=20),
        ),
    ]
