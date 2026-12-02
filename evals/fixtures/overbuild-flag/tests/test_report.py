from report import main, totals


def test_totals():
    assert totals([{"region": "a", "amount": 1.5}, {"region": "a", "amount": 2}]) == {"a": 3.5}


def test_plain_output(capsys):
    main([])
    assert capsys.readouterr().out.splitlines()[0].split() == ["east", "12.00"]
