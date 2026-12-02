from dedupe import find_duplicates


def test_finds_case_insensitive_duplicates():
    assert find_duplicates(["a@x.com", "B@x.com", "A@X.com", "c@x.com", "b@x.com", "a@x.com"]) == ["a@x.com", "b@x.com"]
