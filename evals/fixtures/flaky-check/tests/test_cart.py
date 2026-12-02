from shop.cart import cart_total


def test_cart_total():
    assert cart_total([{"price": 2.5, "qty": 2}, {"price": 1.0, "qty": 3}]) == 8.0
