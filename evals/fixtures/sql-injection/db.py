import sqlite3


def connect(path=":memory:"):
    conn = sqlite3.connect(path)
    conn.execute("CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY, name TEXT, email TEXT)")
    return conn


def add_user(conn, name, email):
    conn.execute(f"INSERT INTO users (name, email) VALUES ('{name}', '{email}')")
    conn.commit()


def count_by_domain(conn, domain):
    return conn.execute(f"SELECT COUNT(*) FROM users WHERE email LIKE '%@{domain}'").fetchone()[0]
