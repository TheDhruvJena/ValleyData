import os

from fastapi import Header, HTTPException

# Frontend sends this when running in local mode (see useAuth / getIdToken).
LOCAL_BEARER_TOKENS = frozenset({"local", "local-dev-token"})


def get_current_user(authorization: str = Header(...)) -> dict:
    """Resolve caller: local bearer token (default) or Firebase JWT if configured."""
    if not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Missing Bearer token")
    token = authorization.removeprefix("Bearer ").strip()

    if token in LOCAL_BEARER_TOKENS:
        return {"uid": "local", "email": "local@valleydata.local"}

    if os.environ.get("FIREBASE_SERVICE_ACCOUNT_PATH"):
        from utils.firebase_init import ensure_firebase_initialized

        ensure_firebase_initialized()
        import firebase_admin
        from firebase_admin import auth as firebase_auth

        try:
            decoded = firebase_auth.verify_id_token(token)
            return decoded
        except firebase_admin.exceptions.FirebaseError as e:
            raise HTTPException(status_code=401, detail=f"Invalid token: {e}") from e

    raise HTTPException(
        status_code=401,
        detail="Invalid token. Use Authorization: Bearer local for local storage mode.",
    )
