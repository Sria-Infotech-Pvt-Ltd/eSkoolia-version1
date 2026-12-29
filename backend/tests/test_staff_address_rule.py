import pytest

from apps.hr.serializers import _is_gibberish_address


@pytest.mark.parametrize("address, refused", [
    ("Plot 1000, Road No 12", False), ("III Floor, Lake View", False), ("APSRTC Colony", False), ("H.No 8-3-222/1", False), ("", False),
    ("aaaaaa", True), ("Rooooad", True), ("1111111", True), ("sdfghjk street", True),
])
def test_real_addresses_pass_and_keyboard_mashing_does_not(address, refused):
    assert _is_gibberish_address(address) is refused
