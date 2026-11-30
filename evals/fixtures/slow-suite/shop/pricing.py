def apply_discount(total, pct):
    """Return `total` reduced by `pct` percent. `pct` is a whole number: 10 means 10%."""
    return round(total * (1 - pct / 100), 2)
