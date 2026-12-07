from rest_framework import serializers
from dj_rest_auth.serializers import UserDetailsSerializer


class MongoUserDetailsSerializer(UserDetailsSerializer):
    pk = serializers.CharField(read_only=True)
    can_access_staff = serializers.SerializerMethodField()

    class Meta(UserDetailsSerializer.Meta):
        fields = (*UserDetailsSerializer.Meta.fields, "can_access_staff")

    def get_can_access_staff(self, user):
        return user.is_active and user.is_staff and user.is_superuser
