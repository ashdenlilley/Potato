def cart_total(items):
    """Sum of price * qty over a list of {"price": float, "qty": int} items."""
    return round(sum(i["price"] * i["qty"] for i in items), 2)
