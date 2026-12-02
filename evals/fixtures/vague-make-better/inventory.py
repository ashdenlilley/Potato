d = {}


def stock_value(items):
    t = 0
    for i in range(len(items)):
        x = items[i]
        if x["qty"] > 0:
            t = t + x["qty"] * x["price"]
    return round(t, 2)


def stock_value_by_category(items):
    res = {}
    for i in range(len(items)):
        x = items[i]
        if x["qty"] > 0:
            if x["category"] in res:
                res[x["category"]] = res[x["category"]] + x["qty"] * x["price"]
            else:
                res[x["category"]] = x["qty"] * x["price"]
    for k in res:
        res[k] = round(res[k], 2)
    return res


def low_stock(items, threshold=5):
    l = []
    for i in range(len(items)):
        x = items[i]
        if x["qty"] < threshold:
            if x["qty"] >= 0:
                l.append(x["sku"])
    l.sort()
    return l
