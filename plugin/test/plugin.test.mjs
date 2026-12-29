import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { createFigma } from "./mock-figma.mjs";

const YELLOW = { r: 1, g: 0.85, b: 0.4 };
const INK = { r: 0.1, g: 0.1, b: 0.12 };
const solid = (c) => ({ type: "SOLID", color: { r: c.r, g: c.g, b: c.b }, opacity: 1 });
const plain = (value) => JSON.parse(JSON.stringify(value));

async function runOk(app, ops) {
  const reply = await app.run(ops);
  assert.equal(reply.type, "job-complete", reply.error);
  return reply.result.tempIdMap;
}

async function runError(app, ops) {
  const reply = await app.run(ops);
  assert.equal(reply.type, "job-error");
  return reply.error;
}

const DESIGN_OPS = [
  { op: "CREATE_FRAME", tempId: "f", name: "Card", x: 10, y: 20, w: 360, h: 200, cornerRadius: 16,
    fills: [YELLOW], layoutMode: "VERTICAL", itemSpacing: 8 },
  { op: "CREATE_RECTANGLE", tempId: "r", parentTempId: "f", w: 50, h: 40, stroke: { ...INK, weight: 2, align: "INSIDE" } },
  { op: "CREATE_ELLIPSE", tempId: "e", x: 5, w: 30, h: 30, imageBase64: "AAAA", imageScaleMode: "FIT" },
  { op: "CREATE_TEXT", tempId: "t", parentTempId: "f", text: "Title", fontSize: 24, fontWeight: "Bold" },
];

test("manifest lists design files and FigJam, without dev", () => {
  const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
  assert.deepEqual(manifest.editorType, ["figma", "figjam"]);
  assert.equal(manifest.capabilities, undefined);
});

for (const editor of ["figma", "figjam"]) {
  describe(`existing ops in ${editor}`, () => {
    test("create, update, duplicate, delete", async () => {
      const app = createFigma(editor);
      const ids = await runOk(app, DESIGN_OPS);
      const frame = app.node(ids.f);
      assert.deepEqual([frame.x, frame.y, frame.width, frame.height], [10, 20, 360, 200]);
      assert.deepEqual(plain(frame.fills), [solid(YELLOW)]);
      assert.deepEqual(frame.children.map((n) => n.id), [ids.r, ids.t]);
      assert.equal(app.node(ids.r).strokeWeight, 2);
      assert.deepEqual(plain(app.node(ids.e).fills), [{ type: "IMAGE", imageHash: "image-3", scaleMode: "FIT" }]);
      assert.equal(app.node(ids.t).characters, "Title");

      const next = await runOk(app, [
        { op: "UPDATE_NODE", tempId: "u", nodeId: ids.t, text: "New", fontSize: 30, imageScaleMode: "FILL" },
        { op: "DUPLICATE_NODE", tempId: "d", nodeId: ids.e, name: "Copy" },
        { op: "DELETE_NODE", tempId: "x", nodeId: ids.r },
      ]);
      assert.equal(app.node(ids.t).characters, "New");
      assert.equal(app.node(ids.t).fontSize, 30);
      assert.deepEqual([app.node(next.d).x, app.node(next.d).y], [45, 40]);
      assert.equal(app.node(ids.r), undefined);
    });
  });

  describe(`section and lock ops in ${editor}`, () => {
    test("create and resize a section", async () => {
      const app = createFigma(editor);
      const ids = await runOk(app, [
        { op: "CREATE_SECTION", tempId: "s", name: "Board", x: 100, y: 200, w: 40000, h: 4480, fills: [YELLOW] },
      ]);
      const section = app.node(ids.s);
      assert.deepEqual([section.name, section.x, section.y, section.width, section.height], ["Board", 100, 200, 40000, 4480]);
      await runOk(app, [{ op: "RESIZE_SECTION", tempId: "z", nodeId: ids.s, w: 50000 }]);
      assert.deepEqual([section.width, section.height], [50000, 4480]);
    });

    test("move into a section keeps the canvas position unless x and y are given", async () => {
      const app = createFigma(editor);
      const ids = await runOk(app, [
        { op: "CREATE_SECTION", tempId: "s", x: 100, y: 200 },
        { op: "CREATE_RECTANGLE", tempId: "a", x: 150, y: 260 },
        { op: "CREATE_RECTANGLE", tempId: "b", x: 0, y: 0 },
      ]);
      await runOk(app, [
        { op: "MOVE_TO_SECTION", tempId: "m1", nodeId: ids.a, parentNodeId: ids.s },
        { op: "MOVE_TO_SECTION", tempId: "m2", nodeId: ids.b, parentNodeId: ids.s, x: 7, y: 8 },
      ]);
      const [a, b] = [app.node(ids.a), app.node(ids.b)];
      assert.equal(a.parent.id, ids.s);
      assert.deepEqual([a.x, a.y, b.x, b.y], [50, 60, 7, 8]);
      assert.deepEqual([a.absoluteTransform[0][2], a.absoluteTransform[1][2]], [150, 260]);
    });

    test("move into a section made in the same batch", async () => {
      const app = createFigma(editor);
      const { r } = await runOk(app, [{ op: "CREATE_RECTANGLE", tempId: "r" }]);
      const ids = await runOk(app, [
        { op: "CREATE_SECTION", tempId: "s" },
        { op: "MOVE_TO_SECTION", tempId: "m", nodeId: r, parentTempId: "s" },
      ]);
      assert.equal(app.node(r).parent.id, ids.s);
    });

    test("section ops reject nodes that are not sections", async () => {
      const app = createFigma(editor);
      const ids = await runOk(app, [
        { op: "CREATE_FRAME", tempId: "f" },
        { op: "CREATE_RECTANGLE", tempId: "r" },
      ]);
      assert.match(
        await runError(app, [{ op: "MOVE_TO_SECTION", tempId: "m", nodeId: ids.r, parentNodeId: ids.f }]),
        /is a FRAME, not a SECTION/
      );
      assert.match(
        await runError(app, [{ op: "RESIZE_SECTION", tempId: "z", nodeId: ids.r, w: 10 }]),
        /is a RECTANGLE, not a SECTION/
      );
      assert.match(
        await runError(app, [{ op: "MOVE_TO_SECTION", tempId: "m", nodeId: "9:9", parentNodeId: ids.f }]),
        /Node '9:9' not found/
      );
      assert.equal(app.node(ids.r).parent, app.page);
    });

    test("lock and unlock", async () => {
      const app = createFigma(editor);
      const { r } = await runOk(app, [{ op: "CREATE_RECTANGLE", tempId: "r" }]);
      await runOk(app, [{ op: "SET_LOCKED", tempId: "l", nodeId: r, locked: true }]);
      assert.equal(app.node(r).locked, true);
      await runOk(app, [{ op: "SET_LOCKED", tempId: "l", nodeId: r, locked: false }]);
      assert.equal(app.node(r).locked, false);
      assert.match(
        await runError(app, [{ op: "SET_LOCKED", tempId: "l", nodeId: app.page.id, locked: true }]),
        /PAGE node cannot be locked/
      );
    });
  });
}

describe("FigJam nodes", () => {
  test("create a filled sticky inside a section", async () => {
    const app = createFigma("figjam");
    const ids = await runOk(app, [
      { op: "CREATE_SECTION", tempId: "s", x: 1000, y: 1000 },
      { op: "CREATE_STICKY", tempId: "n", parentTempId: "s", x: 40, y: 60, text: "Hello", fills: [YELLOW],
        textFills: [INK], fontSize: 20, fontWeight: "Bold", isWideWidth: true, authorVisible: false },
    ]);
    const sticky = app.node(ids.n);
    assert.equal(sticky.parent.id, ids.s);
    assert.deepEqual([sticky.x, sticky.y, sticky.isWideWidth, sticky.authorVisible], [40, 60, true, false]);
    assert.equal(sticky.text.characters, "Hello");
    assert.deepEqual(plain(sticky.text.fontName), { family: "Inter", style: "Bold" });
    assert.equal(sticky.text.fontSize, 20);
    assert.deepEqual(plain(sticky.fills), [solid(YELLOW)]);
    assert.deepEqual(plain(sticky.text.fills), [solid(INK)]);
  });

  test("create a shape with text", async () => {
    const app = createFigma("figjam");
    const { b } = await runOk(app, [
      { op: "CREATE_SHAPE_WITH_TEXT", tempId: "b", shapeType: "ELLIPSE", w: 220, text: "Wish",
        fills: [YELLOW], stroke: { ...INK, weight: 3 } },
    ]);
    const shape = app.node(b);
    assert.deepEqual([shape.shapeType, shape.width, shape.height, shape.strokeWeight], ["ELLIPSE", 220, 208, 3]);
    assert.equal(shape.text.characters, "Wish");
    assert.deepEqual(plain(shape.text.fontName), { family: "Inter", style: "Medium" });
  });

  test("a font error leaves no empty sticky or shape", async () => {
    for (const op of ["CREATE_STICKY", "CREATE_SHAPE_WITH_TEXT"]) {
      const app = createFigma("figjam");
      const error = await runError(app, [{ op, tempId: "n", text: "x", fontFamily: "Missing" }]);
      assert.match(error, /could not be loaded/);
      assert.equal(app.page.children.length, 0);
    }
  });

  test("update the text of a sticky, keep its font", async () => {
    const app = createFigma("figjam");
    const { n } = await runOk(app, [{ op: "CREATE_STICKY", tempId: "n", text: "Old", fontWeight: "Bold" }]);
    await runOk(app, [{ op: "UPDATE_NODE", tempId: "u", nodeId: n, text: "New", imageScaleMode: "FILL" }]);
    assert.equal(app.node(n).text.characters, "New");
    assert.equal(app.node(n).text.fontName.style, "Bold");
  });

  test("unsupported fields fail before anything changes", async () => {
    const app = createFigma("figjam");
    const ids = await runOk(app, [
      { op: "CREATE_STICKY", tempId: "n", text: "Old" },
      { op: "CREATE_SHAPE_WITH_TEXT", tempId: "b" },
      { op: "CREATE_SECTION", tempId: "s" },
    ]);
    assert.match(
      await runError(app, [{ op: "UPDATE_NODE", tempId: "u", nodeId: ids.n, text: "New", w: 300, cornerRadius: 4 }]),
      /in FigJam: FigJam does not support changing w, cornerRadius on a STICKY node/
    );
    assert.equal(app.node(ids.n).text.characters, "Old");
    assert.match(await runError(app, [{ op: "UPDATE_NODE", tempId: "u", nodeId: ids.b, cornerRadius: 4 }]), /cornerRadius on a SHAPE_WITH_TEXT/);
    assert.match(await runError(app, [{ op: "UPDATE_NODE", tempId: "u", nodeId: ids.s, text: "x" }]), /text on a SECTION/);
  });

  test("duplicate stays in the section", async () => {
    const app = createFigma("figjam");
    const ids = await runOk(app, [
      { op: "CREATE_SECTION", tempId: "s", x: 1000 },
      { op: "CREATE_STICKY", tempId: "n", parentTempId: "s", x: 10, y: 10, text: "Hi" },
    ]);
    const { d } = await runOk(app, [{ op: "DUPLICATE_NODE", tempId: "d", nodeId: ids.n }]);
    assert.equal(app.node(d).parent.id, ids.s);
    assert.deepEqual([app.node(d).x, app.node(d).y], [50, 50]);
  });

  test("the tree shows text, shape type and lock", async () => {
    const app = createFigma("figjam");
    const ids = await runOk(app, [
      { op: "CREATE_SECTION", tempId: "s" },
      { op: "CREATE_STICKY", tempId: "n", parentTempId: "s", text: "Hi" },
      { op: "CREATE_SHAPE_WITH_TEXT", tempId: "b", parentTempId: "s", shapeType: "DIAMOND", text: "Yes" },
    ]);
    await runOk(app, [{ op: "SET_LOCKED", tempId: "l", nodeId: ids.b, locked: true }]);
    const [sticky, shape] = (await app.read()).children[0].children;
    assert.equal(sticky.text, "Hi");
    assert.equal("locked" in sticky, false);
    assert.deepEqual([shape.text, shape.shapeType, shape.locked], ["Yes", "DIAMOND", true]);
  });
});

describe("design files", () => {
  test("a FigJam-only op rejects the whole batch before the first change", async () => {
    for (const op of ["CREATE_STICKY", "CREATE_SHAPE_WITH_TEXT"]) {
      const app = createFigma("figma");
      const error = await runError(app, [{ op: "CREATE_FRAME", tempId: "f" }, { op, tempId: "n" }]);
      assert.match(error, new RegExp(`^Op 1 \\(${op}, tempId=n\\): ${op} works only in FigJam`));
      assert.equal(app.page.children.length, 0);
    }
  });

  test("error text, silent skips and tree output stay as they were", async () => {
    const app = createFigma("figma");
    assert.equal(
      await runError(app, [{ op: "UPDATE_NODE", tempId: "u", nodeId: "9:9" }]),
      "Op 0 (UPDATE_NODE, tempId=u): Node '9:9' not found"
    );
    const { e } = await runOk(app, [{ op: "CREATE_ELLIPSE", tempId: "e", w: 30, h: 30 }]);
    await runOk(app, [{ op: "UPDATE_NODE", tempId: "u", nodeId: e, cornerRadius: 4, text: "x" }]);
    await runOk(app, [{ op: "SET_LOCKED", tempId: "l", nodeId: e, locked: true }]);
    assert.deepEqual((await app.read()).children, [
      { id: e, name: "ELLIPSE", type: "ELLIPSE", x: 0, y: 0, width: 30, height: 30 },
    ]);
  });
});
