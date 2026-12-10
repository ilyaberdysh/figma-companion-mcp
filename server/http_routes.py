from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel

from .auth import require_auth
from .job_queue import JobQueue
from .ops_schema import serialize_ops, validate_ops

router = APIRouter(prefix="/api", dependencies=[Depends(require_auth)])

_queue: JobQueue | None = None


def init_routes(queue: JobQueue) -> APIRouter:
    global _queue
    _queue = queue
    return router


class CompleteBody(BaseModel):
    result: dict


class ErrorBody(BaseModel):
    error: str


class ReadResponseBody(BaseModel):
    data: dict


class EnqueueBody(BaseModel):
    ops: list[dict]


class DirectReadBody(BaseModel):
    depth: int = 2


class DirectScreenshotBody(BaseModel):
    node_id: str = ""
    scale: float = 1.0


@router.post("/jobs")
def enqueue_job(body: EnqueueBody):
    """Validate and enqueue a plugin operation batch from a local client."""
    assert _queue is not None
    try:
        batch = validate_ops(body.ops)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    job = _queue.create_job(serialize_ops(batch))
    return job.to_summary()


@router.post("/read")
def read_canvas(body: DirectReadBody):
    """Create a read request and wait for the connected Figma plugin."""
    assert _queue is not None
    if _queue.has_pending_read():
        raise HTTPException(status_code=409, detail="A read request is already pending")

    # Keep the direct HTTP bridge aligned with the MCP tool's supported depth range.
    depth = max(0, min(body.depth, 8))
    req = _queue.create_read_request(depth)
    if not req.event.wait(timeout=30.0):
        raise HTTPException(status_code=504, detail="Figma plugin did not answer the read request")
    return req.response


@router.post("/screenshot")
def capture_canvas(body: DirectScreenshotBody):
    """Create a screenshot request and wait for the connected Figma plugin."""
    assert _queue is not None
    if _queue.has_pending_screenshot():
        raise HTTPException(status_code=409, detail="A screenshot request is already pending")

    # The plugin expects a positive export scale; cap it to avoid accidental huge payloads.
    scale = max(0.1, min(body.scale, 4.0))
    req = _queue.create_screenshot_request(body.node_id, scale)
    if not req.event.wait(timeout=30.0):
        raise HTTPException(status_code=504, detail="Figma plugin did not answer the screenshot request")
    if req.error:
        raise HTTPException(status_code=502, detail=req.error)
    return {"base64": req.base64}


@router.get("/jobs/next")
def get_next_job():
    assert _queue is not None
    _queue.record_poll()
    job = _queue.next_pending()
    if job is None:
        return Response(status_code=204)
    return {"id": job.id, "ops": job.ops}


@router.get("/jobs/{job_id}")
def get_job(job_id: str):
    """Return the current state of a queued plugin operation batch."""
    assert _queue is not None
    job = _queue.get_job(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Job not found")
    return job.to_dict()


@router.post("/jobs/{job_id}/complete")
def complete_job(job_id: str, body: CompleteBody):
    assert _queue is not None
    if _queue.complete_job(job_id, body.result):
        return {"ok": True}
    return Response(status_code=404, content='{"error": "job not found or not in_progress"}')


@router.post("/jobs/{job_id}/error")
def error_job(job_id: str, body: ErrorBody):
    assert _queue is not None
    if _queue.fail_job(job_id, body.error):
        return {"ok": True}
    return Response(status_code=404, content='{"error": "job not found or not in_progress"}')


@router.get("/read-request")
def get_read_request():
    assert _queue is not None
    _queue.record_poll()
    req = _queue.get_pending_read()
    if req is None:
        return Response(status_code=204)
    return {"id": req.id, "depth": req.depth}


@router.post("/read-request/{req_id}/response")
def submit_read_response(req_id: str, body: ReadResponseBody):
    assert _queue is not None
    if _queue.fulfill_read_request(req_id, body.data):
        return {"ok": True}
    return Response(status_code=404, content='{"error": "read request not found"}')


class ScreenshotResponseBody(BaseModel):
    base64: str


@router.get("/screenshot-request")
def get_screenshot_request():
    assert _queue is not None
    _queue.record_poll()
    req = _queue.get_pending_screenshot()
    if req is None:
        return Response(status_code=204)
    return {"id": req.id, "nodeId": req.node_id, "scale": req.scale}


@router.post("/screenshot-request/{req_id}/response")
def submit_screenshot_response(req_id: str, body: ScreenshotResponseBody):
    assert _queue is not None
    if _queue.fulfill_screenshot_request(req_id, body.base64):
        return {"ok": True}
    return Response(status_code=404, content='{"error": "screenshot request not found"}')


@router.post("/screenshot-request/{req_id}/error")
def submit_screenshot_error(req_id: str, body: ErrorBody):
    assert _queue is not None
    if _queue.fail_screenshot_request(req_id, body.error):
        return {"ok": True}
    return Response(status_code=404, content='{"error": "screenshot request not found"}')
