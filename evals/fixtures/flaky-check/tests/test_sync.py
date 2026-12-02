from shop.sync import sync_window_open


def test_sync_window_is_open():
    assert sync_window_open()
