import ipaddress


def client_ip(request) -> str:
    """The visitor's address, for limits and logs.

    Each proxy adds the address it saw to the end of X-Forwarded-For, while a visitor can write anything at the
    start of it. So the list is read from the end, past our own machines, to the first outside address.
    """
    seen = [part.strip() for part in request.META.get("HTTP_X_FORWARDED_FOR", "").split(",")]
    seen = [ip for ip in seen if _valid(ip)] + ([request.META["REMOTE_ADDR"]] if _valid(request.META.get("REMOTE_ADDR", "")) else [])
    outside = [ip for ip in seen if ipaddress.ip_address(ip).is_global]
    near = [ip for ip in seen if not ipaddress.ip_address(ip).is_loopback]
    return (outside or near or seen or [""])[-1]


def _valid(text) -> bool:
    try:
        ipaddress.ip_address(text)
    except ValueError:
        return False
    return True
