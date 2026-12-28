# Figma Companion MCP

**Let an AI agent read, build, and edit your Figma file or FigJam board node by node.**

[English](README.md) · [Русский](README.ru.md)

Figma Companion MCP is a small local MCP server plus a Figma development plugin. Your agent (Claude Code, Claude Desktop, Cursor, Codex, or any MCP client) calls tools like `enqueue_ops` and `take_screenshot`. The server queues those calls, the plugin running inside Figma Desktop picks them up, applies them to the open document, and sends results back. The agent sees real node IDs and real screenshots of the live canvas, including unsaved changes.

<p align="center"><img src="docs/plugin-panel.png" width="320" alt="The plugin panel inside Figma, connected to the local server"></p>

- **Builds from scratch:** frames with auto layout, rectangles, ellipses, text, image fills, shadows, strokes.
- **Works on FigJam boards:** stickies, shapes with text, sections, locking.
- **Edits what is there:** update, delete, or deep-clone any node by its Figma ID.
- **Sees its own work:** reads the node tree and exports PNG screenshots of any node.
- **Local and free:** no Figma API token, no Dev Mode seat, no rate limits. Nothing leaves your machine.

It complements the [official Figma MCP server](https://developers.figma.com/docs/figma-mcp-server/): use the official one for design context, variables, and Code Connect; use this one to write to the canvas. Node IDs from one work in the other.

---

## How it works

```mermaid
flowchart LR
    A[MCP client: Claude Code, Cursor, Codex] -->|MCP over stdio or HTTP| T
    subgraph S[figma-mcp-companion server]
        T[MCP tools] --> Q[Job queue]
        B[HTTP bridge on port 8400] --- Q
    end
    P[Plugin UI in Figma Desktop] -->|polls every 1.5 s with bearer token| B
    P <--> C[Plugin code, Figma Plugin API]
    C <--> D[(Open Figma document)]
```

1. The agent calls `enqueue_ops` with a batch of operations. The server validates them (Pydantic schema) and returns a job ID immediately.
2. The plugin polls `GET /api/jobs/next` every 1.5 seconds with the bearer token, receives the batch, and runs it against the current page in order.
3. The plugin posts the result back: a `tempIdMap` from your temporary IDs to the real Figma node IDs, or the error for the op that failed.
4. The agent calls `get_job_status` (it waits up to 15 s by default) and continues: adds children with `parentNodeId`, takes a screenshot, fixes spacing.

`read_node_tree` and `take_screenshot` work the same way, through their own request slots, and wait up to 30 s for the plugin.

**Authorization.** One shared secret, `FIGMA_MCP_TOKEN`. The plugin sends it as `Authorization: Bearer …` on every `/api` call. In `--http` mode the `/mcp` endpoint requires the same header. If you do not set the variable, the server generates a random token on every start and prints it to stderr. The server listens on 127.0.0.1 only.

**Limits worth knowing.**

- Figma **Desktop** app only, with the target file open and the plugin panel open and connected. A closed panel means no one executes the queue.
- The plugin works on the **current page** of the file that is in front. Switch pages in Figma, not in the agent.
- The plugin runs in Figma design files and in FigJam. It does not run in Dev Mode: Figma does not allow `figjam` and `dev` in one manifest.
- One plugin per server. Several open files with the plugin each connected to the same port will race for jobs.
- A batch is applied in order and stops at the first failing op. Earlier ops stay on the canvas; read the tree before you retry.
- At most 100 ops per batch. A job the plugin picked up but did not finish within 30 s is marked failed; finished jobs are kept for 5 minutes.
- Fonts must exist on your machine. Use the exact Figma style names: `"Regular"`, `"Medium"`, `"Semi Bold"`, `"Bold"` (numeric 100 to 900 is mapped to these).
- Images: pass the bytes as `imageBase64`. The plugin does not fetch URLs.

---

## Install

You need Python 3.11+, [uv](https://docs.astral.sh/uv/) (or plain pip), Node 18+ only if you change the plugin, and Figma Desktop.

```bash
git clone https://github.com/ilyaberdysh/figma-companion-mcp.git
cd figma-companion-mcp
uv sync                      # creates .venv and installs the server
uv run figma-mcp-companion --help
```

<details><summary>Without uv</summary>

```bash
python3 -m venv .venv && source .venv/bin/activate
pip install -e .
```
Then use `/abs/path/figma-companion-mcp/.venv/bin/figma-mcp-companion` wherever the examples below say `uv … run figma-mcp-companion`.
</details>

Pick a stable token once and reuse it everywhere:

```bash
python3 -c "import secrets; print(secrets.token_urlsafe(24))"
```

### Load the plugin into Figma

The built plugin is committed in `plugin/dist/`, so you do not need Node to use it.

1. Open **Figma Desktop** (the browser version cannot load development plugins).
2. Open any design file or FigJam board, then **Menu → Plugins → Development → Import plugin from manifest…** and choose `plugin/manifest.json` from this repo.
3. Run it: **Plugins → Development → Figma Companion MCP**.
4. Keep **Server URL** as `http://localhost:8400`, paste your token, press **Connect**. The dot turns green once the server answers.

The plugin is imported once; after that it is in the Development menu of every design file and FigJam board. You only reopen the panel and press Connect.

---

## Connect your MCP client

There are two ways to run the server.

| Mode | How it starts | Use when |
|---|---|---|
| **stdio** (default) | The client launches the server for each session. | One agent session at a time. Simplest setup. |
| **HTTP** (`--http`) | You start one server; clients connect to `http://127.0.0.1:8400/mcp`. | Several sessions or tools at once, or a client that prefers URLs. |

Why it matters: the plugin talks to whichever process owns port 8400. In stdio mode every new session starts another process, and only the first one gets the port. The other sessions report that the bridge is not running. If you work with several agent sessions in parallel, run one shared HTTP server:

```bash
FIGMA_MCP_TOKEN=your-token uv --directory /abs/path/figma-companion-mcp run figma-mcp-companion --http
```

In the examples below replace `/abs/path/figma-companion-mcp` and `your-token`.

### Claude Code

```bash
# stdio
claude mcp add figma-companion -e FIGMA_MCP_TOKEN=your-token -- \
  uv --directory /abs/path/figma-companion-mcp run figma-mcp-companion

# shared HTTP server
claude mcp add --transport http figma-companion http://127.0.0.1:8400/mcp \
  --header "Authorization: Bearer your-token"
```

Add `--scope user` to make it available in every project.

### Claude Desktop

`~/Library/Application Support/Claude/claude_desktop_config.json` (macOS) or `%APPDATA%\Claude\claude_desktop_config.json` (Windows):

```json
{
  "mcpServers": {
    "figma-companion": {
      "command": "uv",
      "args": ["--directory", "/abs/path/figma-companion-mcp", "run", "figma-mcp-companion"],
      "env": { "FIGMA_MCP_TOKEN": "your-token" }
    }
  }
}
```

If Claude Desktop cannot find `uv`, use its full path from `which uv`.

### Cursor

`~/.cursor/mcp.json` (global) or `.cursor/mcp.json` (project):

```json
{
  "mcpServers": {
    "figma-companion": {
      "command": "uv",
      "args": ["--directory", "/abs/path/figma-companion-mcp", "run", "figma-mcp-companion"],
      "env": { "FIGMA_MCP_TOKEN": "your-token" }
    }
  }
}
```

Shared HTTP server instead:

```json
{
  "mcpServers": {
    "figma-companion": {
      "url": "http://127.0.0.1:8400/mcp",
      "headers": { "Authorization": "Bearer your-token" }
    }
  }
}
```

### Codex CLI

`~/.codex/config.toml`:

```toml
[mcp_servers.figma-companion]
command = "uv"
args = ["--directory", "/abs/path/figma-companion-mcp", "run", "figma-mcp-companion"]
env = { FIGMA_MCP_TOKEN = "your-token" }
```

Shared HTTP server instead:

```toml
[mcp_servers.figma-companion]
url = "http://127.0.0.1:8400/mcp"
http_headers = { Authorization = "Bearer your-token" }
```

### Any other MCP client

- **stdio:** command `uv`, args `--directory /abs/path/figma-companion-mcp run figma-mcp-companion`, env `FIGMA_MCP_TOKEN`.
- **Streamable HTTP:** URL `http://127.0.0.1:8400/mcp`, header `Authorization: Bearer <token>`.

### Environment variables

| Variable | Default | Meaning |
|---|---|---|
| `FIGMA_MCP_TOKEN` | random on each start | Shared secret for the plugin and for `/mcp` in HTTP mode |
| `FIGMA_MCP_PORT` | `8400` | Port of the bridge (and of `/mcp` in HTTP mode) |

If you change the port, also change the Server URL in the plugin panel and the two `localhost:8400` entries in `plugin/manifest.json`, then re-import the plugin.

---

## Tools

| Tool | Arguments | What it does |
|---|---|---|
| `enqueue_ops` | `ops: list` | Validates a batch of operations and queues it. Returns the job ID. |
| `get_job_status` | `job_id`, `wait = 15` | Waits up to `wait` seconds, then returns status and `tempIdMap` (temp ID → real node ID) or the error. |
| `list_jobs` | | All jobs the server still remembers, with their status. |
| `read_node_tree` | `depth = 3` | The current page as a tree: id, name, type, position, size, fills, text, font, children. Capped at about 50 000 characters. |
| `take_screenshot` | `node_id = ""`, `scale = 1.0` | PNG of a node, returned as an image. Empty `node_id` means the selection, or the first top-level frame. |

The same server also exposes plain HTTP endpoints for scripts (all need the bearer token): `POST /api/jobs` with `{"ops": [...]}`, `GET /api/jobs/{id}`, `POST /api/read` with `{"depth": 2}`, `POST /api/screenshot` with `{"node_id": "", "scale": 1}`.

### Operations

Every op has `op` and a `tempId` unique within the batch. To nest, use `parentTempId` (a node created earlier in the same batch) or `parentNodeId` (a real Figma ID such as `"16:2"`). `x` and `y` are relative to the parent. Colors are 0 to 1 floats.

| Op | Main fields |
|---|---|
| `CREATE_FRAME` | `w`, `h`, `fills`, `cornerRadius`, `layoutMode` (`NONE`/`HORIZONTAL`/`VERTICAL`), `itemSpacing`, `paddingLeft/Right/Top/Bottom`, `primaryAxisAlignItems`, `counterAxisAlignItems`, `clipsContent`, `dropShadow`, `stroke`. An auto-layout frame without `w`/`h` hugs its content. |
| `CREATE_RECTANGLE` | `w`, `h`, `fills`, `cornerRadius`, `stroke`, `imageBase64`, `imageScaleMode` (`FILL`/`FIT`/`CROP`/`TILE`) |
| `CREATE_ELLIPSE` | `w`, `h`, `fills`, `stroke`, `imageBase64` |
| `CREATE_TEXT` | `text` (required), `fontSize`, `fontFamily` (default Inter), `fontWeight` (`"Bold"` or `700`), `textAlignHorizontal`, `textAutoResize`, `w`, `h`, `lineHeight`, `letterSpacing`, `fills` |
| `UPDATE_NODE` | `nodeId` (required) plus any property to change: `name`, `x`, `y`, `w`, `h`, `fills`, `imageBase64`, `opacity`, `cornerRadius`, `text`, `fontSize`, `fontFamily`, `fontWeight`, `layoutSizingHorizontal`, `layoutSizingVertical` … |
| `DELETE_NODE` | `nodeId` (required) |
| `DUPLICATE_NODE` | `nodeId` (required), optional `name`, `x`, `y`. Deep clone with all children; by default placed 40 px down and right. |
| `CREATE_STICKY` (FigJam only) | `text`, `fills` (sticky color), `textFills`, `fontSize`, `fontFamily`, `fontWeight`, `opacity`, `isWideWidth`, `authorVisible`. The size is fixed by FigJam, so there is no `w`/`h`. |
| `CREATE_SHAPE_WITH_TEXT` (FigJam only) | `shapeType` (default `SQUARE`; `ELLIPSE`, `ROUNDED_RECTANGLE`, `DIAMOND`, `SPEECH_BUBBLE` …), `w`, `h`, `text`, `fills`, `textFills`, `stroke`, `fontSize`, `fontFamily`, `fontWeight`, `opacity` |
| `CREATE_SECTION` | `name` (shown as the title), `w`, `h` (up to 100 000), `fills` |
| `RESIZE_SECTION` | `nodeId` (required), `w` and/or `h`. Children keep their size and position. |
| `MOVE_TO_SECTION` | `nodeId` (required), the target section in `parentNodeId` or `parentTempId`, optional `x`, `y` inside the section. Without `x`/`y` the node stays where it is on the canvas. |
| `SET_LOCKED` | `nodeId` and `locked` (both required) |

Any created child of an auto-layout frame accepts `layoutSizingHorizontal` / `layoutSizingVertical` (`FIXED`/`HUG`/`FILL`). The full schema with limits lives in [`server/ops_schema.py`](server/ops_schema.py).

### FigJam

The first seven ops in the table work in FigJam too. The differences:

- `CREATE_STICKY` and `CREATE_SHAPE_WITH_TEXT` exist only in FigJam. In a design file a batch with either of them is rejected before anything is changed. The section and lock ops work in both editors.
- `UPDATE_NODE` also changes the text and font of stickies, shapes and connectors. If a node type does not support a field (for example `w` on a sticky), the op fails and names the field.
- `DUPLICATE_NODE` keeps the copy of a node in a section inside that section.
- `read_node_tree` also returns the text of stickies, shapes and connectors, `shapeType`, and `locked`.

The six section, sticky, shape and lock ops reject unknown fields. The three `CREATE_` ones also take the common `name`, `x`, `y` and a parent.

```json
[
  { "op": "CREATE_SECTION", "tempId": "ideas", "name": "Ideas", "x": 0, "y": 0, "w": 1200, "h": 800 },
  { "op": "CREATE_STICKY", "tempId": "s1", "parentTempId": "ideas", "x": 80, "y": 120,
    "text": "Try a shorter demo", "fills": [{ "r": 1, "g": 0.85, "b": 0.4 }] },
  { "op": "CREATE_SHAPE_WITH_TEXT", "tempId": "vote", "parentTempId": "ideas", "x": 400, "y": 120,
    "shapeType": "ELLIPSE", "w": 220, "h": 220, "text": "Vote here" },
  { "op": "MOVE_TO_SECTION", "tempId": "m1", "nodeId": "12:418", "parentTempId": "ideas" }
]
```

### Design file example

A card with a title and a button, in one batch.

```json
[
  { "op": "CREATE_FRAME", "tempId": "card", "name": "Card", "x": 0, "y": 0, "w": 360,
    "layoutMode": "VERTICAL", "itemSpacing": 16,
    "paddingLeft": 24, "paddingRight": 24, "paddingTop": 24, "paddingBottom": 24,
    "cornerRadius": 16, "fills": [{ "r": 1, "g": 1, "b": 1 }],
    "dropShadow": { "color": { "r": 0, "g": 0, "b": 0, "a": 0.12 }, "offset": { "x": 0, "y": 8 }, "radius": 24 } },
  { "op": "CREATE_TEXT", "tempId": "title", "parentTempId": "card",
    "text": "Weekly report", "fontSize": 24, "fontWeight": "Bold",
    "fills": [{ "r": 0.1, "g": 0.1, "b": 0.12 }] },
  { "op": "CREATE_FRAME", "tempId": "btn", "parentTempId": "card", "name": "Button",
    "layoutMode": "HORIZONTAL", "paddingLeft": 20, "paddingRight": 20, "paddingTop": 12, "paddingBottom": 12,
    "cornerRadius": 10, "fills": [{ "r": 0.03, "g": 0.4, "b": 1 }] },
  { "op": "CREATE_TEXT", "tempId": "btnLabel", "parentTempId": "btn",
    "text": "Open", "fontSize": 16, "fontWeight": 600, "fills": [{ "r": 1, "g": 1, "b": 1 }] }
]
```

Then change the title in a later batch with the ID from `tempIdMap`:

```json
[{ "op": "UPDATE_NODE", "tempId": "u1", "nodeId": "12:418", "text": "Monthly report" }]
```

In practice you do not write JSON yourself. You ask: *"Read the current page, then build a pricing card next to the hero frame in the same style and show me a screenshot."*

---

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `Plugin not connected. Open the Figma plugin and click Connect.` | The plugin panel is closed, not connected, or the file is not open. Open the file in Figma Desktop, run the plugin, press Connect. The server treats the plugin as connected if it polled in the last 10 s. |
| `HTTP bridge is not running in this MCP session: port 8400 is busy` | Another server process (often another agent session in stdio mode) owns the port, and the plugin talks to that one. Close the other session, or run one shared server with `--http`, or set a different `FIGMA_MCP_PORT`. Find the owner with `lsof -nP -iTCP:8400 -sTCP:LISTEN`. |
| `Timeout: plugin did not respond within 30 seconds` | The plugin polls but could not answer: the file was switched or closed, or Figma was busy with a heavy page. Bring the file to the front and retry with a smaller `depth` or `scale`. |
| Plugin shows **Auth failed (401)** | The token in the panel differs from `FIGMA_MCP_TOKEN`. Without the variable, the token changes on every server start: copy the new one from stderr, or set the variable. |
| Plugin shows **Server unreachable** | No server is running on the URL in the panel. In stdio mode the server only lives while an agent session is open. |
| `Font could not be loaded` | The font or style is not installed, or the style name is off (`"Semi Bold"` with a space, not `"SemiBold"`). |
| Nodes appear in the wrong place | `x`/`y` are relative to the parent. Inside auto layout, the frame sets positions. |
| A batch failed halfway | Ops before the failing one are already on the canvas. Call `read_node_tree` before you retry, so you do not create duplicates. |

---

## Make it your own

Fork the repo, then:

```bash
uv sync --extra dev
uv run pytest            # server tests
uv run ruff check server tests
cd plugin && npm ci
npm run build && npm test              # plugin tests on a mocked Figma API
npm run watch                          # rebuilds dist/ on every change
```

Figma picks up the rebuilt `dist/` the next time you run the plugin. Commit `plugin/dist` together with your source changes; CI checks that it matches.

Where things live:

```
server/
  main.py         entry point, stdio and --http modes, bridge startup
  mcp_tools.py    the five MCP tools and their descriptions (what the agent reads)
  ops_schema.py   Pydantic models for every op: add fields and limits here
  job_queue.py    in-memory queue, timeouts, plugin liveness
  http_routes.py  /api endpoints the plugin and scripts call
  auth.py         bearer token
plugin/
  src/code.ts     runs inside Figma: executes ops, reads the tree, exports PNGs
  src/ui.ts       plugin panel: polling, token, log
  manifest.json   plugin ID, editors, allowed network domains
  test/           runs dist/code.js against a mocked Figma API
tests/            pytest suite for schema, queue, and routes
```

To add a new operation, for example `CREATE_LINE`:

1. Add a `CreateLineOp` model in `server/ops_schema.py` and register it in the `Op` union and `_OP_TYPE_MAP`.
2. Handle `op.op === "CREATE_LINE"` in `executeOps` in `plugin/src/code.ts`.
3. Describe it in the `enqueue_ops` docstring in `server/mcp_tools.py`, so the agent knows it exists.
4. Add a schema test and a plugin test, rebuild the plugin, re-run it in Figma.

If you publish your own plugin build, change `"id"` and `"name"` in `plugin/manifest.json` so it does not clash with this one.

---

## Credits and license

Started as a fork of [Chrismacolor/figma-mcp](https://github.com/Chrismacolor/figma-mcp) (MIT). This version adds FigJam support, image fills, `DUPLICATE_NODE`, larger canvas coordinates, HTTP endpoints for scripts, a shared `--http` mode with token-protected `/mcp`, and a clear error when the bridge port is taken.

MIT, see [LICENSE](LICENSE).
