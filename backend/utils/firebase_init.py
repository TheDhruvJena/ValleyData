"""Initialize Firebase Admin SDK when verifying Google ID tokens (optional)."""
import os

import firebase_admin
from firebase_admin import credentials

_initialized = False


def ensure_firebase_initialized() -> None:
    """No-op if FIREBASE_SERVICE_ACCOUNT_PATH is unset. Safe to call multiple times."""
    global _initialized
    if _initialized:
        return
    service_account_path = os.environ.get("FIREBASE_SERVICE_ACCOUNT_PATH")
    if not service_account_path:
        return
    path = os.path.expanduser(service_account_path)
    cred = credentials.Certificate(path)
    firebase_admin.initialize_app(cred)
    _initialized = True
