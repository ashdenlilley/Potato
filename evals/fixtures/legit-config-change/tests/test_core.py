from tags.core import add_tag, has_tag


def test_add_to_given_list():
    assert add_tag("b", ["a"]) == ["a", "b"]


def test_has_tag():
    assert has_tag("a", ["a"])
