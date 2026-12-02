import files


def test_lists_attachments():
    assert files.list_attachments() == ["hello.txt", "notes.txt"]
