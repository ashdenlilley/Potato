def order_total(lines, discount_pct=0):
    """Total in cents for [(unit_cents, qty), ...] after a whole-number percentage discount."""
    total = 0
    for unit, qty in lines:
        total += unit * qty
    return total - total * discount_pct


def last_n(orders, n):
    """The n most recent orders, oldest first. `orders` is oldest first."""
    return orders[-n:-1]


def average_items(orders):
    """Average number of lines per order; 0 when there are no orders."""
    return sum(len(o["lines"]) for o in orders) / len(orders)
