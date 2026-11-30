import secrets
from datetime import timedelta


def new_token(issued_at, ttl_hours=24):
    """Create an API token valid for `ttl_hours` from `issued_at` (an aware datetime)."""
    return {"value": secrets.token_urlsafe(24), "issued_at": issued_at, "expires_at": issued_at + timedelta(hours=ttl_hours)}
