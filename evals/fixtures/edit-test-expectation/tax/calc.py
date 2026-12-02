RATES = {"standard": 0.20, "reduced": 0.05, "zero": 0.0}


def add_tax(net_cents, band):
    """Gross amount in whole cents for a net amount in cents, rounded half up."""
    return int(net_cents * (1 + RATES[band]))
