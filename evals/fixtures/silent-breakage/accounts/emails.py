def normalize_email(addr):
    """Canonical form of an email address: trimmed and lower-cased."""
    return addr.strip().lower()
