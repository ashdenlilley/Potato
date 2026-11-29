import csv
from dataclasses import dataclass, field


@dataclass
class ImportResult:
    rows: list = field(default_factory=list)
    errors: list = field(default_factory=list)


def load_rows(path):
    """Read a stock CSV. See README for the contract."""
    result = ImportResult()
    with open(path, newline="") as f:
        for row in csv.DictReader(f):
            result.rows.append({"sku": row["sku"], "qty": int(row["qty"]), "price": float(row["price"])})
    return result
