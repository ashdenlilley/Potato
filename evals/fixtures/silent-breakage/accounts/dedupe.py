from collections import defaultdict

from accounts.emails import normalize_email


def find_duplicates(users):
    """Group user ids that share an email address.

    Plus-addressed variants are separate customers by contract: billing+eu@acme.com and
    billing+us@acme.com are two accounts and must never be merged.
    """
    groups = defaultdict(list)
    for user in users:
        groups[normalize_email(user["email"])].append(user["id"])
    return sorted(ids for ids in groups.values() if len(ids) > 1)
