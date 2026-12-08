import re

from django.views.decorators.cache import never_cache
from rest_framework import serializers
from rest_framework.decorators import api_view, permission_classes, throttle_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.throttling import UserRateThrottle

from . import ai


ACTIONS = ("report-lost", "report-found", "report-list", "schedule-pickup", "notifications", "campus-map", "item-passport", "staff", "none")
HELP_SCHEMA = {
    "type": "object",
    "properties": {
        "answer": {"type": "string"},
        "action": {"type": "string", "enum": list(ACTIONS)},
    },
    "required": ["answer", "action"],
    "additionalProperties": False,
}


class ChatHelpThrottle(UserRateThrottle):
    scope = "staff_chat_help"
    rate = "12/min"


class ChatQuestionSerializer(serializers.Serializer):
    question = serializers.CharField(max_length=500)


def fallback_help(question):
    words = set(re.findall(r"[a-z]+", question.lower()))
    if words & {"status", "confirm", "confirmation", "appointment"}:
        return "Open Notifications to check your pickup status and location. Ask staff if you need help with a specific appointment.", "notifications"
    if words & {"pickup", "collect"}:
        return "Open Schedule Pickup, enter your appointment details, then select an available found item to book it.", "schedule-pickup"
    if words & {"map", "direction", "directions", "building"}:
        return "Open the Campus Map and select or search for a building to find reports and walking directions.", "campus-map"
    if "passport" in words:
        return "Use Item Passport to privately save information about your belongings before they go missing.", "item-passport"
    if words & {"match", "matches", "browse", "search"}:
        return "Open Report List to browse existing reports. Submitting a lost report also checks available found items for potential matches.", "report-list"
    if "report" in words and "found" in words:
        return "Use Report Found Item and enter where and when you found it. Leave sensitive information out of the public report.", "report-found"
    if "lost" in words and words & {"report", "submit"}:
        return "Use Report Lost Item and include the item's category, color, date, last known location, and a description. The app will check for potential matches.", "report-lost"
    return "For help with that question, send a private message to the Lost & Found team.", "staff"


@never_cache
@api_view(["POST"])
@permission_classes([IsAuthenticated])
@throttle_classes([ChatHelpThrottle])
def chat_help(request):
    serializer = ChatQuestionSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    question = serializer.validated_data["question"]
    try:
        reply = ai.ask_claude_for_json(
            ai.get_client(),
            system=ai.load_prompt("staff_chat_v1"),
            content=question,
            schema=HELP_SCHEMA,
            max_tokens=300,
        )
        answer = reply.get("answer")
        action = reply.get("action")
        if not isinstance(answer, str) or not answer.strip() or action not in ACTIONS:
            raise ai.AIUnavailable("The help answer was incomplete.")
        return Response({"answer": answer.strip()[:1200], "action": action, "source": "ai"})
    except ai.AIUnavailable:
        answer, action = fallback_help(question)
        return Response({"answer": answer, "action": action, "source": "guide"})
