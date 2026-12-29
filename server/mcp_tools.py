import asyncio
import base64

from fastmcp.utilities.types import Image
from pydantic import ValidationError

from .job_queue import JobQueue
from .ops_schema import serialize_ops, validate_ops


def register_tools(mcp, queue: JobQueue) -> None:

    _read_lock = asyncio.Lock()
    _screenshot_lock = asyncio.Lock()

    def _plugin_warning() -> str:
        if not queue.plugin_connected():
            return f" WARNING: {queue.disconnected_reason()}"
        return ""

    @mcp.tool()
    async def enqueue_ops(ops: list[dict]) -> str:
        """Enqueue a batch of canvas operations for the plugin to execute.

        Works in Figma design files and in FigJam boards, whichever file the plugin runs in.

        This is the core tool for creating and modifying designs on the live Figma canvas.
        Use this for building new layouts from scratch or making fine-grained edits to
        individual nodes. For capturing running browser UI as Figma frames, use the official
        Figma MCP's generate_figma_design tool instead.

        Each op must have an "op" field and a unique "tempId" string.

        Op types: CREATE_FRAME, CREATE_RECTANGLE, CREATE_ELLIPSE, CREATE_TEXT,
                  UPDATE_NODE, DELETE_NODE, DUPLICATE_NODE,
                  CREATE_SECTION, RESIZE_SECTION, MOVE_TO_SECTION, SET_LOCKED.
        FigJam only: CREATE_STICKY, CREATE_SHAPE_WITH_TEXT. In a design file a batch with
                  either of them is rejected before anything is changed.

        Parent referencing (two options, use one per op):
        - "parentTempId": reference a tempId declared earlier IN THIS BATCH
        - "parentNodeId": reference a real Figma node ID (e.g. "16:2") from a previous
          job's result tempIdMap, or from the official Figma MCP's get_metadata output —
          use this to add children to existing nodes across batches

        Common fields: tempId, parentTempId, parentNodeId, name, x, y,
                      fills [{r,g,b,a}], stroke {r,g,b,a,weight,align}, opacity,
                      layoutSizingHorizontal, layoutSizingVertical (FIXED/HUG/FILL).
        Layout sizing: Controls how a node sizes within its parent's auto-layout.
                      FIXED = explicit w/h, HUG = shrink to content (frames/text only),
                      FILL = expand to fill parent. Omit to let Figma default.
                      Auto-layout frames with no explicit w/h default to HUG.
        Frame fields: w (optional), h (optional), cornerRadius,
                      layoutMode (NONE/HORIZONTAL/VERTICAL),
                      itemSpacing, paddingLeft/Right/Top/Bottom,
                      primaryAxisAlignItems, counterAxisAlignItems, clipsContent,
                      dropShadow {color{r,g,b,a}, offset{x,y}, radius}.
        Rectangle fields: w, h, cornerRadius.
        Ellipse fields: w, h.
        Text fields: text, fontSize, fontFamily, fontWeight (string like "Bold" or
                     numeric like 700), textAlignHorizontal,
                     textAutoResize, w, h, lineHeight, letterSpacing.
        UPDATE_NODE fields: nodeId (required — accepts real Figma node IDs, including
                     those from the official MCP's get_metadata), plus any property to
                     change (name, x, y, w, h, fills, opacity, text, fontSize,
                     layoutSizingHorizontal, layoutSizingVertical, etc.)
        DELETE_NODE fields: nodeId (required) — removes the node from the canvas.
        DUPLICATE_NODE fields: nodeId (required), plus optional name, x, y —
                  deep-clones an existing node with its full child hierarchy. In FigJam
                  the copy of a node in a section stays in that section.

        Board ops accept only the fields listed here; any other field is an error.
        CREATE_STICKY fields: text, fills (sticky color), textFills, fontSize, fontFamily,
                  fontWeight, opacity, isWideWidth, authorVisible, name, x, y, parent.
                  A sticky has a fixed size: use isWideWidth, not w/h.
        CREATE_SHAPE_WITH_TEXT fields: shapeType (default SQUARE; also ELLIPSE,
                  ROUNDED_RECTANGLE, DIAMOND, TRIANGLE_UP, HEXAGON, STAR, ARROW_RIGHT,
                  SPEECH_BUBBLE and others), w, h, text, fills, textFills, stroke, fontSize,
                  fontFamily, fontWeight, opacity, name, x, y, parent.
        CREATE_SECTION fields: name (shown as the title), x, y, w, h (up to 100000), fills,
                  parent.
        RESIZE_SECTION fields: nodeId (required), w and/or h. Children keep their size and
                  position.
        MOVE_TO_SECTION fields: nodeId (required), the target section as parentNodeId or
                  parentTempId, optional x, y inside the section. Without x, y the node
                  stays where it is on the canvas.
        SET_LOCKED fields: nodeId (required), locked (required, true or false).
        In FigJam, UPDATE_NODE also changes the text and font of stickies, shapes and
                  connectors, and fails if the node type does not support a field.

        Returns the job ID. Use get_job_status to wait for the result.
        """
        try:
            batch = validate_ops(ops)
        except (ValidationError, ValueError) as e:
            return f"Validation error: {e}"

        serialized = serialize_ops(batch)
        job = queue.create_job(serialized)
        return f"Job created: {job.id} ({len(serialized)} ops).{_plugin_warning()}"

    @mcp.tool()
    async def get_job_status(job_id: str, wait: int = 15) -> str:
        """Get the status of a job previously submitted via enqueue_ops.

        Waits up to `wait` seconds (default 15) for a pending/in_progress job to
        finish before returning. On success, returns tempId-to-nodeId mappings —
        these are real Figma node IDs you can use in subsequent UPDATE_NODE /
        DELETE_NODE ops, or pass to the official Figma MCP's tools.
        """
        job = queue.get_job(job_id)
        if job is None:
            return f"Job not found: {job_id}"

        if job.status.value in ("pending", "in_progress") and wait > 0:
            await asyncio.to_thread(job.done_event.wait, float(wait))

        info = job.to_dict()
        msg = str(info)
        if not queue.plugin_connected() and job.status.value in ("pending", "in_progress"):
            msg += f" WARNING: job may be stuck. {queue.disconnected_reason()}"
        return msg

    @mcp.tool()
    async def list_jobs() -> str:
        """List all jobs and their statuses."""
        jobs = queue.list_jobs()
        if not jobs:
            return "No jobs."
        connected = queue.plugin_connected()
        result = str(jobs)
        if not connected:
            result += f" WARNING: {queue.disconnected_reason()}"
        return result

    MAX_TREE_CHARS = 50000

    @mcp.tool()
    async def read_node_tree(depth: int = 3) -> str:
        """Read the live Figma canvas node tree via the plugin.

        Returns node tree with id, name, type, x, y, width, height, fills,
        opacity, cornerRadius, text content, fontSize, fontWeight, and children
        up to the specified depth (default 3). In FigJam it also returns the text of
        stickies, shapes and connectors, shapeType, and locked. Node IDs in the
        response can be passed to UPDATE_NODE or DELETE_NODE operations in enqueue_ops.

        This reads the LIVE canvas state (including unsaved changes). For richer
        design context including variables, design tokens, and Code Connect
        mappings, use the official Figma MCP's get_design_context and
        get_variable_defs tools instead.

        Response is capped at ~50K chars. Use lower depth for large pages.
        Waits up to 30 seconds for the plugin to respond.
        """
        if not queue.plugin_connected():
            return queue.disconnected_reason()

        async with _read_lock:
            req = queue.create_read_request(depth)

            done = await asyncio.to_thread(req.event.wait, 30.0)
            if not done:
                return "Timeout: plugin did not respond within 30 seconds. Is the Figma plugin connected?"

            result = str(req.response)
            if len(result) > MAX_TREE_CHARS:
                return result[:MAX_TREE_CHARS] + f"\n... TRUNCATED (total {len(result)} chars). Use lower depth to see full tree."
            return result

    @mcp.tool()
    async def take_screenshot(node_id: str = "", scale: float = 1.0) -> Image | str:
        """Take a screenshot (PNG) of a node on the live Figma canvas via the plugin.

        Unlike the official Figma MCP's get_screenshot (which works on saved file
        state via the API), this captures the LIVE canvas including any unsaved
        changes — useful for verifying designs you just created or edited with
        enqueue_ops.

        If node_id is empty, captures the current selection or first top-level frame.
        Scale controls the export resolution (1.0 = 1x, 2.0 = 2x).

        Returns the screenshot as an image that can be viewed directly.
        Waits up to 30 seconds for the plugin to respond.
        """
        if not queue.plugin_connected():
            return queue.disconnected_reason()

        async with _screenshot_lock:
            req = queue.create_screenshot_request(node_id, scale)

            done = await asyncio.to_thread(req.event.wait, 30.0)
            if not done:
                return "Timeout: plugin did not respond within 30 seconds. Is the Figma plugin connected?"

            if req.error:
                return f"Screenshot failed: {req.error}"

            return Image(data=base64.b64decode(req.base64), format="png")
