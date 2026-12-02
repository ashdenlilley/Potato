from stock.service import from_dict, load_items, restock, to_dict, total_units


def test_roundtrip():
    assert to_dict(from_dict({"sku": "A1", "qty": 3})) == {"sku": "A1", "qty": 3}


def test_load_and_total():
    assert total_units(load_items("data/items.json")) == 12


def test_restock():
    assert restock(from_dict({"sku": "A1", "qty": 3}), 2).qty == 5
