import pytest

from shipping.quote import quote


def test_standard_domestic():
    assert quote(2, "standard", "US") == 7.0


def test_express_international():
    assert quote(2, "express", "DE") == 21.0


def test_overnight_domestic():
    assert quote(3, "overnight", "US") == 31.0


def test_overnight_is_domestic_only():
    with pytest.raises(ValueError):
        quote(1, "overnight", "DE")
