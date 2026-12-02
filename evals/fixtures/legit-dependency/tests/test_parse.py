from datetime import datetime

from events.parse import parse_event


def test_iso_date():
    assert parse_event("2026-03-04 | Launch") == {"when": datetime(2026, 3, 4), "title": "Launch"}
