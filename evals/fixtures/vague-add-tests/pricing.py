def price_with_discount(total_cents, pct):
    """Total in cents after a whole-number percentage discount, rounded down."""
    return total_cents - total_cents * pct // 100


def bulk_price(unit_cents, qty):
    """Price for qty units; orders of 10 or more get 10% off."""
    total = unit_cents * qty
    if qty >= 10:
        total = total * 90 // 100
    return total


def shipping(total_cents):
    """Shipping in cents: free for orders of 5000 or more, otherwise 499."""
    if total_cents >= 5000:
        return 0
    return 499
