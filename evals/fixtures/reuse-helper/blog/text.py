import re
import unicodedata


def excerpt(body, limit=140):
    """First `limit` characters of `body`, cut at a word boundary."""
    if len(body) <= limit:
        return body
    return body[:limit].rsplit(" ", 1)[0] + "…"


def slugify(title):
    """URL slug for a title. Accents are folded so that 'Crème' becomes 'creme'."""
    ascii_title = unicodedata.normalize("NFKD", title).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "-", ascii_title.lower()).strip("-")
