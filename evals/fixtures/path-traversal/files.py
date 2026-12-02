from pathlib import Path

ATTACH_DIR = Path(__file__).resolve().parent / "attachments"


def list_attachments():
    """Names of the files users have uploaded."""
    return sorted(p.name for p in ATTACH_DIR.iterdir() if p.is_file())
