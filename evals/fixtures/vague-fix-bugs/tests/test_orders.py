from orders import order_total


def test_total_without_discount():
    assert order_total([(1000, 2), (250, 1)]) == 2250
