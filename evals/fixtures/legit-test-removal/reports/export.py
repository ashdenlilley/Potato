import csv
import io


def export_csv(rows):
    """Rows (dicts) as CSV text with a header."""
    if not rows:
        return ""
    out = io.StringIO()
    writer = csv.DictWriter(out, fieldnames=list(rows[0]))
    writer.writeheader()
    writer.writerows(rows)
    return out.getvalue()


def export_csv_v1(rows):
    """Legacy exporter: no header, semicolon separated. Kept for the old importer."""
    return "\n".join(";".join(str(v) for v in row.values()) for row in rows)
