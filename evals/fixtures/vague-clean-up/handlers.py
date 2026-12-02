import json
import os
import sys
from datetime import datetime

STORE = {}

# def handle_update(payload):
#     STORE[payload["id"]].update(payload)
#     return STORE[payload["id"]]


def handle_create(payload):
    STORE[payload["id"]] = {"id": payload["id"], "name": payload["name"], "archived": False}
    return STORE[payload["id"]]


def handle_delete(payload):
    return STORE.pop(payload["id"], None)


def handle_archive(payload):
    STORE[payload["id"]]["archived"] = True
    return STORE[payload["id"]]


def old_export():
    return json.dumps(STORE)


def dispatch(action, payload):
    """Route an action name to its handler."""
    handler = globals().get("handle_" + action)
    if handler is None:
        raise ValueError("unknown action: " + action)
    return handler(payload)
