from accounts.emails import normalize_email


def subscriber_key(addr):
    """Key used to count unique newsletter subscribers."""
    return normalize_email(addr)
