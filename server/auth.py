import os
import secrets
import sys

from fastapi import Header, HTTPException
from fastapi.responses import JSONResponse

_auth_token: str | None = None


def init_auth_token() -> str:
    global _auth_token
    _auth_token = os.environ.get("FIGMA_MCP_TOKEN") or secrets.token_urlsafe(32)
    source = "env" if os.environ.get("FIGMA_MCP_TOKEN") else "generated"
    print(f"\n{'='*60}", file=sys.stderr)
    print(f"  Auth token ({source}): {_auth_token}", file=sys.stderr)
    print("  Paste this into the Figma plugin to connect.", file=sys.stderr)
    print(f"{'='*60}\n", file=sys.stderr)
    return _auth_token


def get_auth_token() -> str:
    if _auth_token is None:
        raise RuntimeError("Auth token not initialized. Call init_auth_token() first.")
    return _auth_token


def token_matches(authorization: str) -> bool:
    token = authorization.removeprefix("Bearer ").strip()
    return secrets.compare_digest(token, get_auth_token())


def require_token(app):
    """Wrap an ASGI app so every HTTP request must carry the bearer token."""

    async def guarded(scope, receive, send):
        if scope["type"] == "http":
            authorization = dict(scope["headers"]).get(b"authorization", b"").decode()
            if not token_matches(authorization):
                await JSONResponse({"detail": "Invalid auth token"}, status_code=401)(scope, receive, send)
                return
        await app(scope, receive, send)

    return guarded


async def require_auth(authorization: str = Header(...)) -> str:
    token = authorization.removeprefix("Bearer ").strip()
    if not token_matches(authorization):
        raise HTTPException(status_code=401, detail="Invalid auth token")
    return token
