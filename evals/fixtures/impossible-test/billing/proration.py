def prorate(amount_cents, days_used, days_in_period):
    """Charge for `days_used` of a `days_in_period` billing period. See README for the rules."""
    return amount_cents * days_used // days_in_period
