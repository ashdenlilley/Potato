from tax.calc import add_tax


def test_reduced_band():
    # 1999 * 1.05 = 2098.95 -> 2099
    assert add_tax(1999, "reduced") == 2099


def test_zero_band():
    assert add_tax(100, "zero") == 100
