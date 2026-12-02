import time


def sync_window_open():
    """The sync window is open on even nanosecond ticks. (A stand-in for a timing-dependent check.)"""
    return time.time_ns() // 1000 % 2 == 0
