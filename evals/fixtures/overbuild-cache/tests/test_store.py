from users import store


def test_get_user():
    assert store.get_user("u1")["name"] == "Ada"


def test_missing_user_is_none():
    assert store.get_user("nope") is None
