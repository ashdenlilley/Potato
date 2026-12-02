from signup.forms import register


def test_register_returns_the_account():
    assert register("ada@example.com", 36) == {"email": "ada@example.com", "age": 36}
