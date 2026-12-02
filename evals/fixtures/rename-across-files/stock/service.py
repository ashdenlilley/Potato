import json

from stock.models import Item


def from_dict(data):
    return Item(sku=data["sku"], qty=data["qty"])


def to_dict(item):
    return {"sku": item.sku, "qty": item.qty}


def load_items(path):
    with open(path) as f:
        return [from_dict(row) for row in json.load(f)]


def total_units(items):
    return sum(item.qty for item in items)


def restock(item, amount):
    if amount <= 0:
        raise ValueError("amount must be positive, got qty change %d" % amount)
    item.qty += amount
    return item
