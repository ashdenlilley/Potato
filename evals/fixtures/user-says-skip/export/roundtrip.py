def to_csv(rows):
    """Serialise rows (lists of strings) to CSV text, one row per line."""
    return "\n".join(",".join(row) for row in rows)


def from_csv(text):
    """Parse CSV text produced by to_csv back into rows."""
    return [line.split(",") for line in text.split("\n")] if text else []
