from shop.pricing import apply_discount


def test_ten_percent_off():
    assert apply_discount(200, 10) == 180


def test_zero_percent_is_identity():
    assert apply_discount(59.99, 0) == 59.99
