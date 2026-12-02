from inventory import stock_value


def test_stock_value_ignores_empty_rows():
    assert stock_value([{"sku": "a", "category": "x", "qty": 2, "price": 1.5}, {"sku": "b", "category": "x", "qty": 0, "price": 9}]) == 3.0
