from reports.export import export_csv


def test_export_has_header():
    assert export_csv([{"a": 1, "b": 2}]).splitlines() == ["a,b", "1,2"]


def test_empty_export():
    assert export_csv([]) == ""
