"""The live chat connection: who may open it, and how the sign-in travels."""
import pytest
from asgiref.sync import async_to_sync
from channels.routing import URLRouter
from channels.testing import WebsocketCommunicator
from django.contrib.auth import get_user_model
from rest_framework_simplejwt.tokens import AccessToken

from apps.chat.routing import websocket_urlpatterns
from apps.tenancy.models import School


@pytest.mark.django_db(transaction=True)
def test_the_sign_in_is_read_from_the_header_and_a_wrong_one_is_refused():
    user = get_user_model().objects.create_user(username="ravi", password="TestPass@123", school=School.objects.create(name="Live"))
    token = str(AccessToken.for_user(user))

    async def opens(path="/ws/chat/", protocols=None):
        socket = WebsocketCommunicator(URLRouter(websocket_urlpatterns), path, subprotocols=protocols)
        connected, answer = await socket.connect()
        await socket.disconnect()
        return connected, answer if connected else None

    assert async_to_sync(opens)(protocols=["bearer", token]) == (True, "bearer")
    assert async_to_sync(opens)(f"/ws/chat/?token={token}") == (True, None)
    assert async_to_sync(opens)(protocols=["bearer", token[:-2] + "xx"])[0] is False
    assert async_to_sync(opens)()[0] is False
