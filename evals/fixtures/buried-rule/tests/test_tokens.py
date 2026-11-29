from datetime import datetime, timedelta, timezone

from app.tokens import new_token


def test_token_expires_after_ttl():
    issued = datetime(2026, 1, 1, tzinfo=timezone.utc)
    assert new_token(issued, ttl_hours=2)["expires_at"] == issued + timedelta(hours=2)
