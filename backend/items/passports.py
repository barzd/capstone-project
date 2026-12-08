from django.utils.decorators import method_decorator
from django.views.decorators.cache import never_cache
from rest_framework import serializers, viewsets
from rest_framework.permissions import IsAuthenticated

from .models import ItemPassport


class ItemPassportSerializer(serializers.ModelSerializer):
    id = serializers.CharField(read_only=True)

    class Meta:
        model = ItemPassport
        fields = ["id", "name", "category", "serial_number", "description"]


@method_decorator(never_cache, name="dispatch")
class ItemPassportViewSet(viewsets.ModelViewSet):
    serializer_class = ItemPassportSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        return ItemPassport.objects.filter(owner=self.request.user)

    def perform_create(self, serializer):
        serializer.save(owner=self.request.user)
