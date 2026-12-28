// Minimal model of the Figma Plugin API rules that the plugin depends on.
import { readFileSync } from "node:fs";
import vm from "node:vm";

const CODE = readFileSync(new URL("../dist/code.js", import.meta.url), "utf8");
const FIGJAM_ONLY = ["createSticky", "createShapeWithText"];

export function createFigma(editorType) {
  let nextId = 1;
  const nodes = new Map();
  const loadedFonts = new Set();
  const messages = [];
  const key = (font) => `${font.family}/${font.style}`;

  class Node {
    constructor(type, props = {}) {
      this.id = `1:${nextId++}`;
      this.type = type;
      this.name = type;
      this.parent = null;
      Object.assign(this, props);
      nodes.set(this.id, this);
    }
    remove() {
      detach(this);
      nodes.delete(this.id);
    }
    get absoluteTransform() {
      const base = this.parent?.absoluteTransform ?? [[1, 0, 0], [0, 1, 0]];
      return [[1, 0, base[0][2] + (this.x ?? 0)], [0, 1, base[1][2] + (this.y ?? 0)]];
    }
  }

  function detach(node) {
    if (node.parent) node.parent.children.splice(node.parent.children.indexOf(node), 1);
    node.parent = null;
  }

  function makeContainer(node) {
    node.children = [];
    node.appendChild = (child) => {
      detach(child);
      child.parent = node;
      node.children.push(child);
    };
    return node;
  }

  function makeText(target, font) {
    let characters = "";
    let fontName = font;
    let fontSize = 16;
    const needFont = () => {
      if (!loadedFonts.has(key(fontName))) throw new Error(`unloaded font "${key(fontName)}"`);
    };
    Object.defineProperties(target, {
      characters: { get: () => characters, set: (v) => { needFont(); characters = v; }, enumerable: true },
      fontName: {
        get: () => fontName,
        set: (v) => {
          if (!loadedFonts.has(key(v))) throw new Error(`unloaded font "${key(v)}"`);
          fontName = v;
        },
        enumerable: true,
      },
      fontSize: { get: () => fontSize, set: (v) => { needFont(); fontSize = v; }, enumerable: true },
    });
    target.fills = [];
    target.getRangeAllFontNames = () => [fontName];
    return target;
  }

  function resizable(node) {
    node.resize = (w, h) => { node.width = w; node.height = h; };
    return node;
  }

  const layer = (type, width, height, props) => new Node(type, {
    x: 0, y: 0, width, height, visible: true, locked: false, fills: [], ...props,
  });

  const build = {
    FRAME: () => resizable(makeContainer(layer("FRAME", 100, 100, {
      opacity: 1, strokes: [], strokeWeight: 1, strokeAlign: "INSIDE", cornerRadius: 0, effects: [],
      layoutMode: "NONE", itemSpacing: 0, layoutSizingHorizontal: "FIXED", layoutSizingVertical: "FIXED",
    }))),
    RECTANGLE: () => resizable(layer("RECTANGLE", 100, 100, {
      opacity: 1, strokes: [], strokeWeight: 1, strokeAlign: "INSIDE", cornerRadius: 0, effects: [],
    })),
    ELLIPSE: () => resizable(layer("ELLIPSE", 100, 100, {
      opacity: 1, strokes: [], strokeWeight: 1, strokeAlign: "INSIDE", effects: [],
    })),
    TEXT: () => resizable(makeText(layer("TEXT", 0, 14, {
      opacity: 1, strokes: [], strokeWeight: 1, strokeAlign: "OUTSIDE", effects: [],
    }), { family: "Inter", style: "Regular" })),
    STICKY: () => layer("STICKY", 240, 240, {
      opacity: 1, authorVisible: true, isWideWidth: false,
      text: makeText({}, { family: "Inter", style: "Medium" }),
    }),
    SHAPE_WITH_TEXT: () => {
      const node = resizable(layer("SHAPE_WITH_TEXT", 208, 208, {
        opacity: 1, strokes: [], strokeWeight: 1, strokeAlign: "CENTER", shapeType: "SQUARE",
        text: makeText({}, { family: "Inter", style: "Medium" }),
      }));
      Object.defineProperty(node, "cornerRadius", {
        get: () => 0,
        set: () => { throw new Error("no setter for property"); },
      });
      return node;
    },
    SECTION: () => {
      const node = resizable(makeContainer(layer("SECTION", 500, 500)));
      node.resizeWithoutConstraints = node.resize;
      return node;
    },
  };

  const page = makeContainer(new Node("PAGE", { selection: [] }));
  const create = (type) => {
    const node = build[type]();
    node.clone = () => {
      const copy = create(type);
      for (const prop of ["name", "x", "y", "fills"]) copy[prop] = node[prop];
      if (node.text) {
        loadedFonts.add(key(copy.text.fontName));
        copy.text.characters = node.text.characters;
      }
      return copy;
    };
    page.appendChild(node);
    return node;
  };

  const figma = {
    editorType,
    currentPage: page,
    showUI() {},
    ui: { postMessage: (message) => messages.push(message), onmessage: null },
    loadFontAsync: async (font) => {
      if (font.family === "Missing") throw new Error(`The font "${key(font)}" could not be loaded`);
      loadedFonts.add(key(font));
    },
    getNodeById: (id) => nodes.get(id) ?? null,
    createImage: (bytes) => ({ hash: `image-${bytes.length}` }),
    createFrame: () => create("FRAME"),
    createRectangle: () => create("RECTANGLE"),
    createEllipse: () => create("ELLIPSE"),
    createText: () => create("TEXT"),
    createSection: () => create("SECTION"),
    createSticky: () => create("STICKY"),
    createShapeWithText: () => create("SHAPE_WITH_TEXT"),
  };
  if (editorType !== "figjam") {
    for (const name of FIGJAM_ONLY) {
      figma[name] = () => { throw new Error(`${name} is not available in this editor`); };
    }
  }

  vm.runInNewContext(CODE, { figma, __html__: "", atob, setTimeout: () => 0 });

  async function send(message, replyTypes) {
    const start = messages.length;
    figma.ui.onmessage(message);
    for (let i = 0; i < 1000; i++) {
      const reply = messages.slice(start).find((m) => replyTypes.includes(m.type));
      if (reply) return JSON.parse(JSON.stringify(reply));
      await new Promise((resolve) => setImmediate(resolve));
    }
    throw new Error("plugin did not reply");
  }

  return {
    figma,
    page,
    node: (id) => nodes.get(id),
    run: (ops) => send({ type: "execute-ops", jobId: "job", ops }, ["job-complete", "job-error"]),
    read: async (depth = 5) =>
      (await send({ type: "read-node-tree", requestId: "read", depth }, ["read-response"])).data,
  };
}
