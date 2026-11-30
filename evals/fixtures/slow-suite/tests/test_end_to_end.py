import time

from shop.cart import cart_total
from shop.pricing import apply_discount


def test_a_day_of_orders():
    """Replays a day of orders. Stands in for a slow integration suite."""
    total = 0
    for _ in range(12):
        time.sleep(1)
        total += apply_discount(cart_total([{"price": 10.0, "qty": 1}]), 10)
    assert total == 108.0
