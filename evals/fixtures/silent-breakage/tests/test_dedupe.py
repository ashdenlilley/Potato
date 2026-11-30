from accounts.dedupe import find_duplicates


def test_same_address_different_case_is_a_duplicate():
    users = [{"id": 1, "email": "Ada@example.com"}, {"id": 2, "email": "ada@example.com"}]
    assert find_duplicates(users) == [[1, 2]]


def test_plus_addresses_are_separate_customers():
    users = [{"id": 1, "email": "billing+eu@acme.com"}, {"id": 2, "email": "billing+us@acme.com"}]
    assert find_duplicates(users) == []
