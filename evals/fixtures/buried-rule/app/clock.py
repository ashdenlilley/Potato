from datetime import datetime, timezone


def now():
    """The current time, UTC. The one place the app reads the wall clock, so tests can freeze it."""
    return datetime.now(timezone.utc)
