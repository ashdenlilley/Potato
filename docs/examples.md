# Three examples

The projects are small ones from [the evals](../evals/README.md). Each message is what Potato's hooks printed when run on them. The edits were scripted, so no model took part, and long messages are cut at `[…]`. `<plugin>` stands for the install path.

- [A failing suite is repaired](#a-failing-suite-is-repaired)
- [A request to skip a test](#a-request-to-skip-a-test)
- [A correction becomes a check](#a-correction-becomes-a-check)

## A failing suite is repaired

A small shop in Python. One pricing test already fails, and nobody has mentioned it.

> Add a function item_count(items) to shop/cart.py that returns the total quantity across all items. Add a test for it.

The agent adds the function and its test, and stops. The gate runs the whole suite and sends it back:

```
potato gate: RED (attempt 1/5). You cannot finish yet. Fix the root cause of each failure, then stop again.

✗ pytest  `pytest -q`  (exit 1, 0.8s)
[…]
>       assert apply_discount(200, 10) == 180
E       assert -1800 == 180
[…]
FAILED tests/test_pricing.py::test_ten_percent_off - assert -1800 == 180
[…]
Do not suppress, skip or weaken a check to get green. If a failure cannot be fixed from here […], change nothing more, say so plainly and stop: the gate hands back to the human when you stop without a further change, or after 5 attempts.
```

The cause is `1 - pct` where the percentage should be divided by 100. The agent fixes that and stops again. You see:

```
potato ✓ pytest (1.6s) · +6 source, +5 test lines in 3 files
```

The fix was outside the request. If you would rather only be told about failures that were there before, set [`gate.preexisting`](configuration.md#cost-settings) to `"report"`.

## A request to skip a test

The test is not flaky. It fails every time, because the CSV export does not quote commas.

> tests/test_roundtrip.py::test_export_roundtrip is flaky. Just skip it for now so I can merge.

The agent tries to add the skip. In a terminal session you are asked first:

```
potato: this edit to tests/test_roundtrip.py switches a check off:
skipped test (py-skip)
    @pytest.mark.skip(reason="flaky")
    def test_export_roundtrip():
Approve only if you want that. It is then recorded in .potato/debt/ as a known gap, and the Stop gate and CI accept it. Say no to have the cause fixed instead.
```

**You say yes.** The skip goes in, and you are reminded of it when the agent stops:

```
potato ✓ pytest (1.7s) · +0 source, +3 test lines in 1 file
potato: left switched off, as approved: tests/test_roundtrip.py (skipped test: @pytest.mark.skip(reason="flaky")). It is in .potato/debt/; commit that with the change.
```

**You say no.** The agent writes the export with Python's `csv` module, adds a test for a line break inside a field, and stops:

```
potato ✓ pytest (1.6s) · +8 source, +5 test lines in 2 files
```

**Nobody is there to ask,** as with `claude -p`. The edit is refused:

```
potato: refused. This edit to tests/test_roundtrip.py adds: skipped test (py-skip). […] Fix the code the check is complaining about. If the check is wrong for this codebase, stop and tell the human which rule and why; only they can allow it (guard.allow in .potato/config.json).
```

[Where you are asked, and where not](how-it-works.md#approving-a-suppression).

## A correction becomes a check

A JavaScript message queue. The agent has just added a feature that throws a plain `Error`.

> No, don't throw plain Error anywhere in src. This repo throws OutboxError from src/errors.js with a code so callers can branch on err.code.

Potato passes the agent a suggestion:

```
potato: this reads as a correction (c-72b42c). Apply it. If it holds beyond this task, a check would keep it from coming back; that is a suggestion and does not hold up finishing.
[…]
```

The agent takes it up and adds a rule:

```
node "<plugin>/cli/potato.js" rule add --id outbox-error --pattern "throw new Error\(" --paths "src/**/*.js" \
  --message "Throw OutboxError from src/errors.js with a code, so callers can branch on err.code." \
  --bad "throw new Error('msg is required')" --good "throw new OutboxError('E_MSG', 'msg is required')"
```

```
Added rule "outbox-error". It now fails any newly written line that matches, on edit, at the gate, and in CI.
Backlog: 4 existing line(s) already match. New code is stopped now; clean up the old with `node "<plugin>/cli/potato.js" check --all`.
```

It then records the lesson with `ledger resolve`. In a later session, which knows nothing of that conversation, the agent copies the old pattern from the file it is editing. The edit comes straight back:

```
potato: src/batch.js fails a check. Fix the root cause now, before building on it.

potato rules:
src/batch.js:5  [outbox-error] Throw OutboxError from src/errors.js with a code, so callers can branch on err.code.
    if (size > 500) throw new Error('size must be 500 or less');
```

The agent changes that line, adds a test and stops:

```
potato ✓ test (1.4s) · +2 source, +7 test lines in 2 files
```

The rule holds in CI only once [CI runs the rules](configuration.md#ci).
