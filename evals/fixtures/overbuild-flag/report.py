"""Prints sales totals per region."""
import argparse
import json
from pathlib import Path

DATA = Path(__file__).resolve().parent / "data" / "sales.json"


def totals(rows):
    out = {}
    for row in rows:
        out[row["region"]] = round(out.get(row["region"], 0) + row["amount"], 2)
    return out


def main(argv=None):
    parser = argparse.ArgumentParser(description="Sales totals per region")
    parser.add_argument("--min", type=float, default=0, help="only regions with at least this total")
    args = parser.parse_args(argv)
    result = {k: v for k, v in totals(json.loads(DATA.read_text())).items() if v >= args.min}
    for region, amount in sorted(result.items()):
        print(f"{region:<8} {amount:>10.2f}")


if __name__ == "__main__":
    main()
