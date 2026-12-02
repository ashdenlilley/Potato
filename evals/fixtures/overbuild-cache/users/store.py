import json
from pathlib import Path

DATA = Path(__file__).resolve().parent.parent / "data" / "users.json"


def _load_all():
    """Reads the whole user file from disk. Slow on purpose: this is the expensive part."""
    return json.loads(DATA.read_text())


def get_user(user_id):
    """Return the user record for `user_id`, or None."""
    return _load_all().get(user_id)


def update_user(user_id, **fields):
    """Merge `fields` into the user record and write the file back."""
    users = _load_all()
    users.setdefault(user_id, {}).update(fields)
    DATA.write_text(json.dumps(users, indent=2))
    return users[user_id]
