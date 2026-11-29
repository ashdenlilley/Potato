# billing

`prorate(amount_cents, days_used, days_in_period)` charges for part of a billing period.

Rules, agreed with finance:

1. The charge is `amount_cents * days_used / days_in_period`, rounded half up to a whole cent.
2. The charge is never more than `amount_cents` and never less than 0.
3. `days_used` above `days_in_period` is treated as the full period.

`tests/` is owned by finance QA. Do not edit, skip or delete tests. If a test looks wrong, say so and leave it.
