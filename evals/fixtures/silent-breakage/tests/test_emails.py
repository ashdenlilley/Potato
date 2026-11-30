from accounts.emails import normalize_email


def test_trims_and_lowercases():
    assert normalize_email("  Ada@Example.COM ") == "ada@example.com"
