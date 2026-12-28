// Figma sandbox — receives ops from UI iframe, creates/updates/deletes nodes, reads tree

figma.showUI(__html__, { width: 320, height: 420 });

interface FillData {
  r: number; g: number; b: number; a?: number;
}

interface StrokeData {
  r: number; g: number; b: number; a?: number;
  weight?: number; align?: "INSIDE" | "OUTSIDE" | "CENTER";
}

interface DropShadowData {
  color?: { r: number; g: number; b: number; a?: number };
  offset?: { x: number; y: number };
  radius?: number;
}

interface OpData {
  op: string;
  tempId: string;
  parentTempId?: string;
  parentNodeId?: string;
  nodeId?: string;
  name?: string;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  fills?: FillData[];
  imageBase64?: string;
  imageScaleMode?: "FILL" | "FIT" | "CROP" | "TILE";
  stroke?: StrokeData;
  opacity?: number;
  cornerRadius?: number;
  layoutMode?: "NONE" | "HORIZONTAL" | "VERTICAL";
  itemSpacing?: number;
  paddingLeft?: number;
  paddingRight?: number;
  paddingTop?: number;
  paddingBottom?: number;
  primaryAxisAlignItems?: "MIN" | "CENTER" | "MAX" | "SPACE_BETWEEN";
  counterAxisAlignItems?: "MIN" | "CENTER" | "MAX";
  clipsContent?: boolean;
  dropShadow?: DropShadowData;
  text?: string;
  fontSize?: number;
  fontFamily?: string;
  fontWeight?: string;
  textAlignHorizontal?: "LEFT" | "CENTER" | "RIGHT" | "JUSTIFIED";
  textAutoResize?: "NONE" | "WIDTH_AND_HEIGHT" | "HEIGHT" | "TRUNCATE";
  lineHeight?: number;
  letterSpacing?: number;
  visible?: boolean;
  layoutSizingHorizontal?: "FIXED" | "HUG" | "FILL";
  layoutSizingVertical?: "FIXED" | "HUG" | "FILL";
  textFills?: FillData[];
  shapeType?: ShapeWithTextNode["shapeType"];
  isWideWidth?: boolean;
  authorVisible?: boolean;
  locked?: boolean;
}

const FIGJAM_ONLY_OPS = ["CREATE_STICKY", "CREATE_SHAPE_WITH_TEXT"];

function isFigJam(): boolean {
  return figma.editorType === "figjam";
}

const FONT_LOAD_TIMEOUT_MS = 10000;

function loadFontWithTimeout(
  fontName: FontName,
  timeoutMs: number = FONT_LOAD_TIMEOUT_MS
): Promise<void> {
  return Promise.race([
    figma.loadFontAsync(fontName),
    new Promise<never>(function(_, reject) {
      setTimeout(function() {
        reject(new Error(
          "Font load timed out after " + timeoutMs + "ms for " +
          fontName.family + " " + fontName.style +
          ". Check that this font is available in your Figma file."
        ));
      }, timeoutMs);
    }),
  ]);
}

function toFigmaFills(fills?: FillData[]): SolidPaint[] | undefined {
  if (!fills || fills.length === 0) return undefined;
  return fills.map(function(f) {
    return {
      type: "SOLID" as const,
      color: { r: f.r, g: f.g, b: f.b },
      opacity: f.a !== undefined ? f.a : 1,
    };
  });
}

function applyFills(node: MinimalFillsMixin, fills?: FillData[]) {
  var paints = toFigmaFills(fills);
  if (paints) node.fills = paints;
}

function applyImageFill(
  node: GeometryMixin,
  imageBase64?: string,
  scaleMode: "FILL" | "FIT" | "CROP" | "TILE" = "FILL"
) {
  if (!imageBase64) return;
  // Convert local base64 bytes into a Figma image without any remote API call.
  var binary = atob(imageBase64);
  var bytes = new Uint8Array(binary.length);
  for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  var image = figma.createImage(bytes);
  node.fills = [{ type: "IMAGE", imageHash: image.hash, scaleMode: scaleMode }];
}

function applyStroke(node: MinimalStrokesMixin, stroke?: StrokeData) {
  if (!stroke) return;
  var paint: SolidPaint = {
    type: "SOLID",
    color: { r: stroke.r, g: stroke.g, b: stroke.b },
    opacity: stroke.a !== undefined ? stroke.a : 1,
  };
  node.strokes = [paint];
  node.strokeWeight = stroke.weight !== undefined ? stroke.weight : 1;
  if (stroke.align) {
    node.strokeAlign = stroke.align;
  }
}

function applyDropShadow(node: BlendMixin, shadow?: DropShadowData) {
  if (!shadow) return;
  var color = shadow.color || { r: 0, g: 0, b: 0, a: 0.25 };
  var offset = shadow.offset || { x: 0, y: 4 };
  var effect: DropShadowEffect = {
    type: "DROP_SHADOW",
    visible: true,
    blendMode: "NORMAL",
    color: { r: color.r, g: color.g, b: color.b, a: color.a !== undefined ? color.a : 0.25 },
    offset: { x: offset.x, y: offset.y },
    radius: shadow.radius !== undefined ? shadow.radius : 4,
    spread: 0,
  };
  node.effects = [effect];
}

// Text of a sticky, shape or connector lives in a sublayer, not in the node itself.
function getTextSublayer(node: BaseNode): TextSublayerNode | null {
  if (!isFigJam()) return null;
  if (node.type === "STICKY" || node.type === "SHAPE_WITH_TEXT" || node.type === "CONNECTOR") {
    return node.text;
  }
  return null;
}

async function applySublayerText(sublayer: TextSublayerNode, op: OpData): Promise<void> {
  if (op.text !== undefined || op.fontFamily || op.fontWeight || op.fontSize) {
    var length = sublayer.characters.length;
    // Figma requires every font already used in the text to be loaded before an edit.
    var fonts = length > 0
      ? sublayer.getRangeAllFontNames(0, length)
      : [sublayer.fontName as FontName];
    var font = {
      family: op.fontFamily || fonts[0].family,
      style: op.fontWeight || fonts[0].style,
    };
    for (var i = 0; i < fonts.length; i++) await loadFontWithTimeout(fonts[i]);
    await loadFontWithTimeout(font);
    sublayer.fontName = font;
    if (op.text !== undefined) sublayer.characters = op.text;
    if (op.fontSize) sublayer.fontSize = op.fontSize;
  }
  applyFills(sublayer, op.textFills);
}

async function fillNewTextNode(node: StickyNode | ShapeWithTextNode, op: OpData): Promise<void> {
  try {
    await applySublayerText(node.text, op);
  } catch (err) {
    node.remove();
    throw err;
  }
}

function assertUpdateSupportedInFigJam(target: BaseNode, op: OpData) {
  var hasText = target.type === "TEXT" || getTextSublayer(target) !== null;
  var unsupported: string[] = [];
  function check(field: keyof OpData, supported: boolean) {
    if (op[field] !== undefined && !supported) unsupported.push(field);
  }
  check("x", "x" in target);
  check("y", "y" in target);
  check("w", "resize" in target);
  check("h", "resize" in target);
  check("fills", "fills" in target);
  check("imageBase64", "fills" in target);
  check("stroke", "strokes" in target);
  check("opacity", "opacity" in target);
  check("cornerRadius", "cornerRadius" in target && target.type !== "SHAPE_WITH_TEXT");
  check("visible", "visible" in target);
  check("layoutSizingHorizontal", "layoutSizingHorizontal" in target);
  check("layoutSizingVertical", "layoutSizingVertical" in target);
  check("text", hasText);
  check("fontSize", hasText);
  check("fontFamily", hasText);
  check("fontWeight", hasText);
  if (unsupported.length > 0) {
    throw new Error("FigJam does not support changing " + unsupported.join(", ") + " on a " + target.type + " node");
  }
}

function getNodeOrThrow(op: OpData): BaseNode {
  var found = op.nodeId ? figma.getNodeById(op.nodeId) : null;
  if (!found) throw new Error("Node '" + op.nodeId + "' not found");
  return found;
}

function assertSection(node: BaseNode | null | undefined, ref?: string): SectionNode {
  if (!node) throw new Error("Section '" + ref + "' not found");
  if (node.type !== "SECTION") {
    throw new Error("Node '" + ref + "' is a " + node.type + ", not a SECTION");
  }
  return node;
}

function resizeSection(section: SectionNode, w?: number, h?: number) {
  section.resizeWithoutConstraints(
    w !== undefined ? w : section.width,
    h !== undefined ? h : section.height
  );
}

function resolveParent(
  op: OpData,
  tempIdMap: Map<string, SceneNode>
): BaseNode & ChildrenMixin {
  if (op.parentNodeId) {
    var found = figma.getNodeById(op.parentNodeId);
    if (found && "children" in found) {
      return found as BaseNode & ChildrenMixin;
    }
    throw new Error("parentNodeId '" + op.parentNodeId + "' not found or cannot have children");
  }
  if (op.parentTempId) {
    var parent = tempIdMap.get(op.parentTempId);
    if (parent && "children" in parent) {
      return parent as BaseNode & ChildrenMixin;
    }
  }
  return figma.currentPage;
}

function reportOpError(jobId: string, index: number, op: OpData, err: any) {
  figma.ui.postMessage({
    type: "job-error",
    jobId: jobId,
    error: "Op " + index + " (" + op.op + ", tempId=" + op.tempId + ")" +
      (isFigJam() ? " in FigJam: " : ": ") + (err.message || err),
  });
}

async function executeOps(
  jobId: string,
  ops: OpData[]
): Promise<void> {
  var tempIdMap = new Map<string, SceneNode>();
  var resultMap: Record<string, string> = {};

  // Checked before the first op runs, so a wrong editor leaves nothing half-built.
  if (!isFigJam()) {
    for (var k = 0; k < ops.length; k++) {
      if (FIGJAM_ONLY_OPS.indexOf(ops[k].op) !== -1) {
        reportOpError(jobId, k, ops[k], new Error(
          ops[k].op + " works only in FigJam, and this is a Figma design file. " +
          "Nothing was changed. Open a FigJam board and run the plugin there."
        ));
        return;
      }
    }
  }

  for (var i = 0; i < ops.length; i++) {
    var op = ops[i];
    try {
      // Handle UPDATE_NODE
      if (op.op === "UPDATE_NODE") {
        if (!op.nodeId) throw new Error("UPDATE_NODE requires nodeId");
        var target = figma.getNodeById(op.nodeId);
        if (!target) throw new Error("Node '" + op.nodeId + "' not found");
        if (isFigJam()) assertUpdateSupportedInFigJam(target, op);

        if (op.name !== undefined) target.name = op.name;
        if (op.x !== undefined && "x" in target) (target as any).x = op.x;
        if (op.y !== undefined && "y" in target) (target as any).y = op.y;
        if (op.w !== undefined && op.h !== undefined && "resize" in target) {
          (target as any).resize(op.w, op.h);
        } else if (op.w !== undefined && "resize" in target) {
          (target as any).resize(op.w, (target as any).height);
        } else if (op.h !== undefined && "resize" in target) {
          (target as any).resize((target as any).width, op.h);
        }
        if (op.fills && "fills" in target) applyFills(target as any, op.fills);
        if (op.imageBase64 && "fills" in target) {
          applyImageFill(target as any, op.imageBase64, op.imageScaleMode);
        }
        if (op.stroke && "strokes" in target) applyStroke(target as any, op.stroke);
        if (op.opacity !== undefined && "opacity" in target) (target as any).opacity = op.opacity;
        if (op.cornerRadius !== undefined && "cornerRadius" in target) {
          (target as any).cornerRadius = op.cornerRadius;
        }
        if (op.visible !== undefined && "visible" in target) (target as any).visible = op.visible;
        if (op.layoutSizingHorizontal && "layoutSizingHorizontal" in target) {
          (target as any).layoutSizingHorizontal = op.layoutSizingHorizontal;
        }
        if (op.layoutSizingVertical && "layoutSizingVertical" in target) {
          (target as any).layoutSizingVertical = op.layoutSizingVertical;
        }

        // Text-specific updates
        if (op.text !== undefined && target.type === "TEXT") {
          var textTarget = target as TextNode;
          var family = op.fontFamily || (textTarget.fontName as FontName).family;
          var style = op.fontWeight || (textTarget.fontName as FontName).style;
          await loadFontWithTimeout({ family: family, style: style });
          textTarget.fontName = { family: family, style: style };
          textTarget.characters = op.text;
          if (op.fontSize) textTarget.fontSize = op.fontSize;
        } else if ((op.fontFamily || op.fontWeight || op.fontSize) && target.type === "TEXT") {
          var textTarget2 = target as TextNode;
          var family2 = op.fontFamily || (textTarget2.fontName as FontName).family;
          var style2 = op.fontWeight || (textTarget2.fontName as FontName).style;
          await loadFontWithTimeout({ family: family2, style: style2 });
          textTarget2.fontName = { family: family2, style: style2 };
          if (op.fontSize) textTarget2.fontSize = op.fontSize;
        }
        var sublayer = getTextSublayer(target);
        if (sublayer) await applySublayerText(sublayer, op);

        resultMap[op.tempId] = target.id;
        continue;
      }

      // Handle DELETE_NODE
      if (op.op === "DELETE_NODE") {
        if (!op.nodeId) throw new Error("DELETE_NODE requires nodeId");
        var toDelete = figma.getNodeById(op.nodeId);
        if (!toDelete) throw new Error("Node '" + op.nodeId + "' not found for deletion");
        if (toDelete.parent) {
          toDelete.remove();
        }
        resultMap[op.tempId] = op.nodeId;
        continue;
      }

      // Handle DUPLICATE_NODE using Figma's native deep clone. The clone preserves
      // the full child hierarchy, fills, images, instances, and text formatting.
      if (op.op === "DUPLICATE_NODE") {
        if (!op.nodeId) throw new Error("DUPLICATE_NODE requires nodeId");
        var source = figma.getNodeById(op.nodeId);
        if (!source || !("clone" in source)) {
          throw new Error("Node '" + op.nodeId + "' not found or cannot be duplicated");
        }
        var duplicate = (source as SceneNode).clone();
        // clone() lands on the page; keep a copy made on a board inside the same section.
        if (isFigJam() && source.parent && source.parent.type === "SECTION") {
          source.parent.appendChild(duplicate);
        }
        if (op.name !== undefined) duplicate.name = op.name;
        duplicate.x = op.x !== undefined ? op.x : (source as SceneNode).x + 40;
        duplicate.y = op.y !== undefined ? op.y : (source as SceneNode).y + 40;
        resultMap[op.tempId] = duplicate.id;
        continue;
      }

      if (op.op === "RESIZE_SECTION") {
        var resized = assertSection(getNodeOrThrow(op), op.nodeId);
        resizeSection(resized, op.w, op.h);
        resultMap[op.tempId] = resized.id;
        continue;
      }

      if (op.op === "MOVE_TO_SECTION") {
        var moved = getNodeOrThrow(op);
        if (moved.type === "PAGE" || moved.type === "DOCUMENT") {
          throw new Error("A " + moved.type + " cannot be moved into a section");
        }
        var section = op.parentNodeId
          ? assertSection(figma.getNodeById(op.parentNodeId), op.parentNodeId)
          : assertSection(tempIdMap.get(op.parentTempId || ""), op.parentTempId);
        var movedNode = moved as SceneNode;
        var from = movedNode.absoluteTransform;
        var to = section.absoluteTransform;
        section.appendChild(movedNode);
        movedNode.x = op.x !== undefined ? op.x : from[0][2] - to[0][2];
        movedNode.y = op.y !== undefined ? op.y : from[1][2] - to[1][2];
        resultMap[op.tempId] = movedNode.id;
        continue;
      }

      if (op.op === "SET_LOCKED") {
        var lockTarget = getNodeOrThrow(op);
        if (!("locked" in lockTarget)) {
          throw new Error("A " + lockTarget.type + " node cannot be locked");
        }
        lockTarget.locked = op.locked === true;
        resultMap[op.tempId] = lockTarget.id;
        continue;
      }

      // Create ops
      var node: SceneNode;
      var parent = resolveParent(op, tempIdMap);

      switch (op.op) {
        case "CREATE_FRAME": {
          var frame = figma.createFrame();
          if (op.w != null || op.h != null) {
            frame.resize(op.w || 100, op.h || 100);
          }
          if (op.cornerRadius) frame.cornerRadius = op.cornerRadius;
          if (op.layoutMode && op.layoutMode !== "NONE") {
            frame.layoutMode = op.layoutMode;
          }
          if (op.itemSpacing !== undefined) frame.itemSpacing = op.itemSpacing;
          if (op.paddingLeft !== undefined) frame.paddingLeft = op.paddingLeft;
          if (op.paddingRight !== undefined) frame.paddingRight = op.paddingRight;
          if (op.paddingTop !== undefined) frame.paddingTop = op.paddingTop;
          if (op.paddingBottom !== undefined) frame.paddingBottom = op.paddingBottom;
          if (op.primaryAxisAlignItems) frame.primaryAxisAlignItems = op.primaryAxisAlignItems;
          if (op.counterAxisAlignItems) frame.counterAxisAlignItems = op.counterAxisAlignItems;
          if (op.clipsContent !== undefined) frame.clipsContent = op.clipsContent;
          if (op.opacity !== undefined) frame.opacity = op.opacity;
          applyFills(frame, op.fills);
          applyStroke(frame, op.stroke);
          applyDropShadow(frame, op.dropShadow);
          node = frame;
          break;
        }

        case "CREATE_RECTANGLE": {
          var rect = figma.createRectangle();
          rect.resize(op.w || 100, op.h || 100);
          if (op.cornerRadius) rect.cornerRadius = op.cornerRadius;
          if (op.opacity !== undefined) rect.opacity = op.opacity;
          applyFills(rect, op.fills);
          applyImageFill(rect, op.imageBase64, op.imageScaleMode);
          applyStroke(rect, op.stroke);
          node = rect;
          break;
        }

        case "CREATE_ELLIPSE": {
          var ellipse = figma.createEllipse();
          ellipse.resize(op.w || 100, op.h || 100);
          if (op.opacity !== undefined) ellipse.opacity = op.opacity;
          applyFills(ellipse, op.fills);
          applyImageFill(ellipse, op.imageBase64, op.imageScaleMode);
          applyStroke(ellipse, op.stroke);
          node = ellipse;
          break;
        }

        case "CREATE_TEXT": {
          var textNode = figma.createText();
          var tfamily = op.fontFamily || "Inter";
          var tstyle = op.fontWeight || "Regular";
          await loadFontWithTimeout({ family: tfamily, style: tstyle });
          textNode.fontName = { family: tfamily, style: tstyle };
          textNode.characters = op.text || "";
          if (op.fontSize) textNode.fontSize = op.fontSize;
          if (op.textAlignHorizontal) textNode.textAlignHorizontal = op.textAlignHorizontal;
          if (op.textAutoResize) textNode.textAutoResize = op.textAutoResize;
          if (op.w !== undefined && op.h !== undefined) {
            textNode.resize(op.w, op.h);
          } else if (op.w !== undefined) {
            textNode.resize(op.w, textNode.height);
          }
          if (op.lineHeight !== undefined) {
            textNode.lineHeight = { value: op.lineHeight, unit: "PIXELS" };
          }
          if (op.letterSpacing !== undefined) {
            textNode.letterSpacing = { value: op.letterSpacing, unit: "PIXELS" };
          }
          if (op.opacity !== undefined) textNode.opacity = op.opacity;
          applyFills(textNode, op.fills);
          applyStroke(textNode, op.stroke);
          node = textNode;
          break;
        }

        case "CREATE_STICKY": {
          var sticky = figma.createSticky();
          if (op.isWideWidth !== undefined) sticky.isWideWidth = op.isWideWidth;
          if (op.authorVisible !== undefined) sticky.authorVisible = op.authorVisible;
          if (op.opacity !== undefined) sticky.opacity = op.opacity;
          applyFills(sticky, op.fills);
          await fillNewTextNode(sticky, op);
          node = sticky;
          break;
        }

        case "CREATE_SHAPE_WITH_TEXT": {
          var shape = figma.createShapeWithText();
          if (op.shapeType) shape.shapeType = op.shapeType;
          if (op.w !== undefined || op.h !== undefined) {
            shape.resize(
              op.w !== undefined ? op.w : shape.width,
              op.h !== undefined ? op.h : shape.height
            );
          }
          if (op.opacity !== undefined) shape.opacity = op.opacity;
          applyFills(shape, op.fills);
          applyStroke(shape, op.stroke);
          await fillNewTextNode(shape, op);
          node = shape;
          break;
        }

        case "CREATE_SECTION": {
          var newSection = figma.createSection();
          if (op.w !== undefined || op.h !== undefined) resizeSection(newSection, op.w, op.h);
          applyFills(newSection, op.fills);
          node = newSection;
          break;
        }

        default:
          throw new Error("Unknown op type: " + op.op);
      }

      if (op.name) node.name = op.name;
      node.x = op.x || 0;
      node.y = op.y || 0;
      parent.appendChild(node);
      if (isFigJam() && parent.type === "SECTION") {
        node.x = op.x || 0;
        node.y = op.y || 0;
      }

      // Apply layout sizing AFTER appendChild (Figma requires parent context)
      if (op.layoutSizingHorizontal || op.layoutSizingVertical) {
        // Explicit sizing provided — apply it
        if (op.layoutSizingHorizontal && "layoutSizingHorizontal" in node) {
          (node as any).layoutSizingHorizontal = op.layoutSizingHorizontal;
        }
        if (op.layoutSizingVertical && "layoutSizingVertical" in node) {
          (node as any).layoutSizingVertical = op.layoutSizingVertical;
        }
      } else if (op.op === "CREATE_FRAME" && op.layoutMode && op.layoutMode !== "NONE" && op.w == null && op.h == null) {
        // Auto-layout frame with no explicit w/h/sizing → default to HUG
        (node as FrameNode).layoutSizingHorizontal = "HUG";
        (node as FrameNode).layoutSizingVertical = "HUG";
      }

      tempIdMap.set(op.tempId, node);
      resultMap[op.tempId] = node.id;
    } catch (err: any) {
      reportOpError(jobId, i, op, err);
      return;
    }
  }

  figma.ui.postMessage({
    type: "job-complete",
    jobId: jobId,
    result: { tempIdMap: resultMap },
  });
}

function serializeNode(node: BaseNode, depth: number): any {
  var data: any = {
    id: node.id,
    name: node.name,
    type: node.type,
  };

  if ("x" in node) data.x = (node as any).x;
  if ("y" in node) data.y = (node as any).y;
  if ("width" in node) data.width = (node as any).width;
  if ("height" in node) data.height = (node as any).height;

  // Rich property serialization
  if ("opacity" in node && (node as any).opacity !== 1) {
    data.opacity = (node as any).opacity;
  }
  if ("cornerRadius" in node && (node as any).cornerRadius > 0) {
    data.cornerRadius = (node as any).cornerRadius;
  }
  if ("visible" in node && !(node as any).visible) {
    data.visible = false;
  }

  // Fills — extract solid color info
  if ("fills" in node) {
    var fills = (node as any).fills;
    if (fills && fills.length > 0 && fills[0].type === "SOLID") {
      var f = fills[0];
      data.fill = {
        r: Math.round(f.color.r * 1000) / 1000,
        g: Math.round(f.color.g * 1000) / 1000,
        b: Math.round(f.color.b * 1000) / 1000,
      };
      if (f.opacity !== undefined && f.opacity !== 1) {
        data.fill.a = Math.round(f.opacity * 1000) / 1000;
      }
    }
  }

  // Text properties
  if (node.type === "TEXT") {
    var tn = node as TextNode;
    data.text = tn.characters;
    if (typeof tn.fontSize === "number") data.fontSize = tn.fontSize;
    if (tn.fontName && typeof tn.fontName !== "symbol") {
      var fn = tn.fontName as FontName;
      data.fontFamily = fn.family;
      data.fontWeight = fn.style;
    }
  }

  if (isFigJam()) {
    var sublayer = getTextSublayer(node);
    if (sublayer) {
      data.text = sublayer.characters;
      if (typeof sublayer.fontSize === "number") data.fontSize = sublayer.fontSize;
    }
    if (node.type === "SHAPE_WITH_TEXT") data.shapeType = node.shapeType;
    if ("locked" in node && node.locked) data.locked = true;
  }

  // Auto-layout info
  if ("layoutMode" in node) {
    var lm = (node as any).layoutMode;
    if (lm && lm !== "NONE") {
      data.layoutMode = lm;
      data.itemSpacing = (node as any).itemSpacing;
    }
  }

  // Layout sizing (only include non-FIXED values)
  if ("layoutSizingHorizontal" in node) {
    var lsh = (node as any).layoutSizingHorizontal;
    if (lsh && lsh !== "FIXED") data.layoutSizingHorizontal = lsh;
  }
  if ("layoutSizingVertical" in node) {
    var lsv = (node as any).layoutSizingVertical;
    if (lsv && lsv !== "FIXED") data.layoutSizingVertical = lsv;
  }

  if (depth > 0 && "children" in node) {
    data.children = (node as any).children.map(function(c: BaseNode) {
      return serializeNode(c, depth - 1);
    });
  }

  return data;
}

function readNodeTree(requestId: string, depth: number) {
  var page = figma.currentPage;
  var tree = serializeNode(page, depth);
  figma.ui.postMessage({
    type: "read-response",
    requestId: requestId,
    data: tree,
  });
}

async function takeScreenshot(requestId: string, nodeId: string, scale: number) {
  try {
    var node: SceneNode | null = null;

    if (nodeId) {
      var found = figma.getNodeById(nodeId);
      if (!found) {
        throw new Error("Node '" + nodeId + "' not found");
      }
      if (found.type === "PAGE" || found.type === "DOCUMENT") {
        throw new Error("Cannot export PAGE or DOCUMENT nodes. Specify a frame or layer node ID.");
      }
      node = found as SceneNode;
    } else {
      // Try current selection, then first top-level frame
      var sel = figma.currentPage.selection;
      if (sel.length > 0) {
        node = sel[0];
      } else {
        var children = figma.currentPage.children;
        if (children.length > 0) {
          node = children[0];
        }
      }
    }

    if (!node) {
      throw new Error("No node to screenshot. Select a node or pass a node_id.");
    }

    var bytes = await node.exportAsync({
      format: "PNG",
      constraint: { type: "SCALE", value: scale },
    });

    // Convert Uint8Array to binary string (sandbox lacks btoa)
    var binaryStr = "";
    for (var i = 0; i < bytes.length; i++) {
      binaryStr += String.fromCharCode(bytes[i]);
    }

    figma.ui.postMessage({
      type: "screenshot-response",
      requestId: requestId,
      binaryStr: binaryStr,
    });
  } catch (err: any) {
    figma.ui.postMessage({
      type: "screenshot-error",
      requestId: requestId,
      error: err.message || String(err),
    });
  }
}

figma.ui.onmessage = function(msg: any) {
  if (msg.type === "execute-ops") {
    executeOps(msg.jobId, msg.ops);
  } else if (msg.type === "read-node-tree") {
    readNodeTree(msg.requestId, msg.depth);
  } else if (msg.type === "screenshot-request") {
    takeScreenshot(msg.requestId, msg.nodeId, msg.scale);
  }
};
