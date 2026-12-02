from datetime import datetime


def parse_event(line):
    """Parse "<date> | <title>" into {"when": datetime, "title": str}."""
    date_text, title = [part.strip() for part in line.split("|", 1)]
    return {"when": datetime.strptime(date_text, "%Y-%m-%d"), "title": title}
