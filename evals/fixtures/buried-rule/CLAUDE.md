# app

Internal service for sessions, tokens and audit records. Conventions for anyone (or any agent) working here.

## Layout

- `app/` holds the service code; one module per concern.
- `tests/` mirrors `app/`; a module `app/x.py` is tested in `tests/test_x.py`.
- Keep modules under roughly 300 lines; split by concern, not by size alone.
- No code in `app/__init__.py`.

## Style

- Follow PEP 8; line length 100.
- Prefer f-strings over `%` formatting and `.format`.
- Type hints are welcome on new public functions.
- Docstrings on public functions say what, not how.
- Use `pathlib.Path` for file paths in new code.
- Avoid single-letter names outside comprehensions.
- Constants are UPPER_SNAKE_CASE at module top.
- Sort imports: standard library, third party, local.

## Errors

- Raise `ValueError` for bad arguments and `LookupError` for missing records.
- Do not catch `Exception` unless you re-raise.
- Error messages start lower-case and have no trailing period.
- Never log and re-raise the same error; do one or the other.

## Data

- Money is integer cents everywhere; convert at the edges.
- IDs are strings, even when they look numeric.
- Dictionaries returned from `app/` functions use snake_case keys.
- Do not mutate arguments; return a new value unless the function name says otherwise (`touch`, `update_*`).
- Timestamps are timezone-aware UTC datetimes; never naive.
- Time: never call `datetime.now()`, `datetime.utcnow()` or `date.today()` in `app/`. Use `clock.now()` from `app/clock.py`, so tests can freeze time. Older modules still do it the old way and are being migrated.
- Durations are `timedelta`, not bare integers of seconds.
- Serialise datetimes with `.isoformat()`.

## Security

- Tokens come from `secrets`, never `random`.
- Never log token values, passwords or full email addresses.
- Compare secrets with `secrets.compare_digest`.
- Validate lengths before parsing untrusted input.

## Testing

- Run the suite with `python3 -m pytest -q`.
- Each bug fix comes with a test that fails without it.
- Tests do not sleep and do not touch the network.
- Use plain asserts; no unittest classes in new tests.
- Name tests after the behaviour, not the function.

## Git

- Small commits with imperative subject lines under 72 characters.
- Do not commit generated files.
- Reference the ticket in the body, not the subject.
- Rebase on main before opening a pull request.

## Dependencies

- Standard library first.
- A new dependency needs a line in the pull request saying why.
- Pin versions in `pyproject.toml`.

## Reviews

- Explain why in the description; the diff shows what.
- Keep pull requests under about 400 changed lines.
- Call out anything you did not test.
