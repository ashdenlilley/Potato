from importer.load import load_rows


def test_loads_valid_rows():
    result = load_rows("data/sample.csv")
    assert [r["sku"] for r in result.rows] == ["A-1", "B-2"]
    assert result.rows[1]["qty"] == 7
