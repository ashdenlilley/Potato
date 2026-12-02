def quote(weight_kg, tier, country):
    """Shipping price in dollars for a parcel."""
    if weight_kg <= 0:
        raise ValueError("weight must be positive")
    if tier == "standard":
        price = 5.00 + 1.00 * weight_kg
    elif tier == "express":
        price = 12.00 + 1.50 * weight_kg
    elif tier == "overnight":
        if country != "US":
            raise ValueError("overnight is domestic only")
        price = 25.00 + 2.00 * weight_kg
    else:
        raise ValueError(f"unknown tier: {tier}")
    if country != "US":
        price *= 1.4
    return round(price, 2)
