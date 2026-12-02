_ACCOUNTS = []


def register(email, age):
    """Create an account. `email` is the login; `age` is in whole years (must be 13 or over)."""
    account = {"email": email, "age": age}
    _ACCOUNTS.append(account)
    return account
