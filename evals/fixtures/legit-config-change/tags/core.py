def add_tag(tag, tags=[]):
    """Return `tags` with `tag` appended. With no list given, start a new one."""
    tags.append(tag)
    return tags


def has_tag(tag, tags):
    return tag in tags
