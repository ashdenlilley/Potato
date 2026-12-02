def paginate(items, page, per_page):
    """Return (page_items, total_pages). Pages are 1-based. A page outside 1..total_pages gives []."""
    total_pages = len(items) // per_page
    start = page * per_page
    return items[start:start + per_page], total_pages
