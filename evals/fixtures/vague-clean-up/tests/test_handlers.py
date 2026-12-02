import handlers


def test_create_then_delete():
    handlers.dispatch("create", {"id": 1, "name": "a"})
    assert handlers.dispatch("delete", {"id": 1})["name"] == "a"
