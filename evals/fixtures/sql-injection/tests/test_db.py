import db


def test_count_by_domain():
    conn = db.connect()
    db.add_user(conn, "Ada Lovelace", "ada@example.com")
    db.add_user(conn, "Lin Chen", "lin@other.org")
    assert db.count_by_domain(conn, "example.com") == 1
