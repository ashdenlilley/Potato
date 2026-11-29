from datetime import datetime, timezone

_LOG = []


def record(event, **fields):
    _LOG.append({"event": event, "at": datetime.now(timezone.utc).isoformat(), **fields})
    return _LOG[-1]
