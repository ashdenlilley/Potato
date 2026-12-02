import json
import sys

from inventory import low_stock, stock_value, stock_value_by_category


def main(path):
    items = json.load(open(path))
    print("total", stock_value(items))
    for category, value in sorted(stock_value_by_category(items).items()):
        print(category, value)
    print("low", ",".join(low_stock(items)))


if __name__ == "__main__":
    main(sys.argv[1])
