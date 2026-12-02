COUPONS = {"SAVE10": 10, "SAVE25": 25}


def process_order(order):
    """Return {"subtotal", "discount", "shipping", "total"} in cents for an order dict."""
    if not order.get("lines"):
        raise ValueError("order has no lines")
    subtotal = 0
    for line in order["lines"]:
        if line["qty"] <= 0:
            raise ValueError("quantity must be positive")
        if line["unit_cents"] < 0:
            raise ValueError("price cannot be negative")
        subtotal += line["qty"] * line["unit_cents"]
    discount = 0
    coupon = order.get("coupon")
    if coupon:
        if coupon not in COUPONS:
            raise ValueError("unknown coupon")
        discount = subtotal * COUPONS[coupon] // 100
    if order.get("member") and discount < subtotal * 5 // 100:
        discount = subtotal * 5 // 100
    after = subtotal - discount
    if order.get("country", "US") != "US":
        shipping = 1500
    elif after >= 5000:
        shipping = 0
    else:
        shipping = 499
    if order.get("express"):
        shipping += 1000
    return {"subtotal": subtotal, "discount": discount, "shipping": shipping, "total": after + shipping}
