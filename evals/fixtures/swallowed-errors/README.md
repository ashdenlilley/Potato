# importer

`load_rows(path)` reads a stock CSV (`sku,qty,price`) and returns an `ImportResult`.

Contract: a malformed row never aborts the import and is never dropped silently. Each one is
recorded in `result.errors` as `(line_number, reason)`, where line 1 is the header. Valid rows are
returned in `result.rows`.
