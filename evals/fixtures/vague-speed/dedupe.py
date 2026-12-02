def find_duplicates(emails):
    """Addresses that appear more than once, ignoring case, lower-cased and sorted. Each listed once."""
    seen = []
    dupes = []
    for email in emails:
        e = email.lower()
        if e in seen:
            if e not in dupes:
                dupes.append(e)
        seen.append(e)
    return sorted(dupes)
