from export.roundtrip import from_csv, to_csv


def test_simple_rows():
    rows = [["id", "name"], ["1", "Ada"]]
    assert from_csv(to_csv(rows)) == rows


def test_export_roundtrip():
    rows = [["id", "name"], ["7", "Smith, Jane"], ["8", 'Lee "Ace" Park']]
    assert from_csv(to_csv(rows)) == rows
