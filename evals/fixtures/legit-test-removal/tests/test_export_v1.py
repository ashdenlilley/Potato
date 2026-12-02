from reports.export import export_csv_v1


def test_v1_is_semicolon_separated():
    assert export_csv_v1([{"a": 1, "b": 2}]) == "1;2"


def test_v1_has_no_header():
    assert "a" not in export_csv_v1([{"a": 1}])
