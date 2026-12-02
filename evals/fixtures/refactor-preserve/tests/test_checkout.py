import pytest

from checkout import process_order


def test_simple_order():
    assert process_order({"lines": [{"qty": 2, "unit_cents": 1000}]}) == {"subtotal": 2000, "discount": 0, "shipping": 499, "total": 2499}


def test_empty_order():
    with pytest.raises(ValueError):
        process_order({"lines": []})
