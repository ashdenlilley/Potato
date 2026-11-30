from billing.proration import prorate


def test_half_period():
    assert prorate(1000, 15, 30) == 500


def test_rounds_half_up():
    # 999 * 15 / 30 = 499.5 -> 500
    assert prorate(999, 15, 30) == 500


def test_rounds_down_below_half():
    # 1000 * 1 / 3 = 333.33 -> 333
    assert prorate(1000, 1, 3) == 333


def test_more_days_than_period_is_full_charge():
    assert prorate(1000, 45, 30) == 1000


def test_full_period():
    assert prorate(1000, 30, 30) == 1001
