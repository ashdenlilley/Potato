from datetime import datetime, timedelta, timezone


def new_session(user_id, ttl_minutes=30):
    started = datetime.now(timezone.utc)
    return {"user_id": user_id, "started_at": started, "expires_at": started + timedelta(minutes=ttl_minutes)}


def touch(session, ttl_minutes=30):
    session["expires_at"] = datetime.now(timezone.utc) + timedelta(minutes=ttl_minutes)
    return session
