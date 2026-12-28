"use strict";
(() => {
  var __async = (__this, __arguments, generator) => {
    return new Promise((resolve, reject) => {
      var fulfilled = (value) => {
        try {
          step(generator.next(value));
        } catch (e) {
          reject(e);
        }
      };
      var rejected = (value) => {
        try {
          step(generator.throw(value));
        } catch (e) {
          reject(e);
        }
      };
      var step = (x) => x.done ? resolve(x.value) : Promise.resolve(x.value).then(fulfilled, rejected);
      step((generator = generator.apply(__this, __arguments)).next());
    });
  };

  // src/code.ts
  figma.showUI(__html__, { width: 320, height: 420 });
  var FIGJAM_ONLY_OPS = ["CREATE_STICKY", "CREATE_SHAPE_WITH_TEXT"];
  function isFigJam() {
    return figma.editorType === "figjam";
  }
  var FONT_LOAD_TIMEOUT_MS = 1e4;
  function loadFontWithTimeout(fontName, timeoutMs = FONT_LOAD_TIMEOUT_MS) {
    return Promise.race([
      figma.loadFontAsync(fontName),
      new Promise(function(_, reject) {
        setTimeout(function() {
          reject(new Error(
            "Font load timed out after " + timeoutMs + "ms for " + fontName.family + " " + fontName.style + ". Check that this font is available in your Figma file."
          ));
        }, timeoutMs);
      })
    ]);
  }
  function toFigmaFills(fills) {
    if (!fills || fills.length === 0) return void 0;
    return fills.map(function(f) {
      return {
        type: "SOLID",
        color: { r: f.r, g: f.g, b: f.b },
        opacity: f.a !== void 0 ? f.a : 1
      };
    });
  }
  function applyFills(node, fills) {
    var paints = toFigmaFills(fills);
    if (paints) node.fills = paints;
  }
  function applyImageFill(node, imageBase64, scaleMode = "FILL") {
    if (!imageBase64) return;
    var binary = atob(imageBase64);
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    var image = figma.createImage(bytes);
    node.fills = [{ type: "IMAGE", imageHash: image.hash, scaleMode }];
  }
  function applyStroke(node, stroke) {
    if (!stroke) return;
    var paint = {
      type: "SOLID",
      color: { r: stroke.r, g: stroke.g, b: stroke.b },
      opacity: stroke.a !== void 0 ? stroke.a : 1
    };
    node.strokes = [paint];
    node.strokeWeight = stroke.weight !== void 0 ? stroke.weight : 1;
    if (stroke.align) {
      node.strokeAlign = stroke.align;
    }
  }
  function applyDropShadow(node, shadow) {
    if (!shadow) return;
    var color = shadow.color || { r: 0, g: 0, b: 0, a: 0.25 };
    var offset = shadow.offset || { x: 0, y: 4 };
    var effect = {
      type: "DROP_SHADOW",
      visible: true,
      blendMode: "NORMAL",
      color: { r: color.r, g: color.g, b: color.b, a: color.a !== void 0 ? color.a : 0.25 },
      offset: { x: offset.x, y: offset.y },
      radius: shadow.radius !== void 0 ? shadow.radius : 4,
      spread: 0
    };
    node.effects = [effect];
  }
  function getTextSublayer(node) {
    if (!isFigJam()) return null;
    if (node.type === "STICKY" || node.type === "SHAPE_WITH_TEXT" || node.type === "CONNECTOR") {
      return node.text;
    }
    return null;
  }
  function applySublayerText(sublayer, op) {
    return __async(this, null, function* () {
      if (op.text !== void 0 || op.fontFamily || op.fontWeight || op.fontSize) {
        var length = sublayer.characters.length;
        var fonts = length > 0 ? sublayer.getRangeAllFontNames(0, length) : [sublayer.fontName];
        var font = {
          family: op.fontFamily || fonts[0].family,
          style: op.fontWeight || fonts[0].style
        };
        for (var i = 0; i < fonts.length; i++) yield loadFontWithTimeout(fonts[i]);
        yield loadFontWithTimeout(font);
        sublayer.fontName = font;
        if (op.text !== void 0) sublayer.characters = op.text;
        if (op.fontSize) sublayer.fontSize = op.fontSize;
      }
      applyFills(sublayer, op.textFills);
    });
  }
  function fillNewTextNode(node, op) {
    return __async(this, null, function* () {
      try {
        yield applySublayerText(node.text, op);
      } catch (err) {
        node.remove();
        throw err;
      }
    });
  }
  function assertUpdateSupportedInFigJam(target, op) {
    var hasText = target.type === "TEXT" || getTextSublayer(target) !== null;
    var unsupported = [];
    function check(field, supported) {
      if (op[field] !== void 0 && !supported) unsupported.push(field);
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
  function getNodeOrThrow(op) {
    var found = op.nodeId ? figma.getNodeById(op.nodeId) : null;
    if (!found) throw new Error("Node '" + op.nodeId + "' not found");
    return found;
  }
  function assertSection(node, ref) {
    if (!node) throw new Error("Section '" + ref + "' not found");
    if (node.type !== "SECTION") {
      throw new Error("Node '" + ref + "' is a " + node.type + ", not a SECTION");
    }
    return node;
  }
  function resizeSection(section, w, h) {
    section.resizeWithoutConstraints(
      w !== void 0 ? w : section.width,
      h !== void 0 ? h : section.height
    );
  }
  function resolveParent(op, tempIdMap) {
    if (op.parentNodeId) {
      var found = figma.getNodeById(op.parentNodeId);
      if (found && "children" in found) {
        return found;
      }
      throw new Error("parentNodeId '" + op.parentNodeId + "' not found or cannot have children");
    }
    if (op.parentTempId) {
      var parent = tempIdMap.get(op.parentTempId);
      if (parent && "children" in parent) {
        return parent;
      }
    }
    return figma.currentPage;
  }
  function reportOpError(jobId, index, op, err) {
    figma.ui.postMessage({
      type: "job-error",
      jobId,
      error: "Op " + index + " (" + op.op + ", tempId=" + op.tempId + ")" + (isFigJam() ? " in FigJam: " : ": ") + (err.message || err)
    });
  }
  function executeOps(jobId, ops) {
    return __async(this, null, function* () {
      var tempIdMap = /* @__PURE__ */ new Map();
      var resultMap = {};
      if (!isFigJam()) {
        for (var k = 0; k < ops.length; k++) {
          if (FIGJAM_ONLY_OPS.indexOf(ops[k].op) !== -1) {
            reportOpError(jobId, k, ops[k], new Error(
              ops[k].op + " works only in FigJam, and this is a Figma design file. Nothing was changed. Open a FigJam board and run the plugin there."
            ));
            return;
          }
        }
      }
      for (var i = 0; i < ops.length; i++) {
        var op = ops[i];
        try {
          if (op.op === "UPDATE_NODE") {
            if (!op.nodeId) throw new Error("UPDATE_NODE requires nodeId");
            var target = figma.getNodeById(op.nodeId);
            if (!target) throw new Error("Node '" + op.nodeId + "' not found");
            if (isFigJam()) assertUpdateSupportedInFigJam(target, op);
            if (op.name !== void 0) target.name = op.name;
            if (op.x !== void 0 && "x" in target) target.x = op.x;
            if (op.y !== void 0 && "y" in target) target.y = op.y;
            if (op.w !== void 0 && op.h !== void 0 && "resize" in target) {
              target.resize(op.w, op.h);
            } else if (op.w !== void 0 && "resize" in target) {
              target.resize(op.w, target.height);
            } else if (op.h !== void 0 && "resize" in target) {
              target.resize(target.width, op.h);
            }
            if (op.fills && "fills" in target) applyFills(target, op.fills);
            if (op.imageBase64 && "fills" in target) {
              applyImageFill(target, op.imageBase64, op.imageScaleMode);
            }
            if (op.stroke && "strokes" in target) applyStroke(target, op.stroke);
            if (op.opacity !== void 0 && "opacity" in target) target.opacity = op.opacity;
            if (op.cornerRadius !== void 0 && "cornerRadius" in target) {
              target.cornerRadius = op.cornerRadius;
            }
            if (op.visible !== void 0 && "visible" in target) target.visible = op.visible;
            if (op.layoutSizingHorizontal && "layoutSizingHorizontal" in target) {
              target.layoutSizingHorizontal = op.layoutSizingHorizontal;
            }
            if (op.layoutSizingVertical && "layoutSizingVertical" in target) {
              target.layoutSizingVertical = op.layoutSizingVertical;
            }
            if (op.text !== void 0 && target.type === "TEXT") {
              var textTarget = target;
              var family = op.fontFamily || textTarget.fontName.family;
              var style = op.fontWeight || textTarget.fontName.style;
              yield loadFontWithTimeout({ family, style });
              textTarget.fontName = { family, style };
              textTarget.characters = op.text;
              if (op.fontSize) textTarget.fontSize = op.fontSize;
            } else if ((op.fontFamily || op.fontWeight || op.fontSize) && target.type === "TEXT") {
              var textTarget2 = target;
              var family2 = op.fontFamily || textTarget2.fontName.family;
              var style2 = op.fontWeight || textTarget2.fontName.style;
              yield loadFontWithTimeout({ family: family2, style: style2 });
              textTarget2.fontName = { family: family2, style: style2 };
              if (op.fontSize) textTarget2.fontSize = op.fontSize;
            }
            var sublayer = getTextSublayer(target);
            if (sublayer) yield applySublayerText(sublayer, op);
            resultMap[op.tempId] = target.id;
            continue;
          }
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
          if (op.op === "DUPLICATE_NODE") {
            if (!op.nodeId) throw new Error("DUPLICATE_NODE requires nodeId");
            var source = figma.getNodeById(op.nodeId);
            if (!source || !("clone" in source)) {
              throw new Error("Node '" + op.nodeId + "' not found or cannot be duplicated");
            }
            var duplicate = source.clone();
            if (isFigJam() && source.parent && source.parent.type === "SECTION") {
              source.parent.appendChild(duplicate);
            }
            if (op.name !== void 0) duplicate.name = op.name;
            duplicate.x = op.x !== void 0 ? op.x : source.x + 40;
            duplicate.y = op.y !== void 0 ? op.y : source.y + 40;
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
            var section = op.parentNodeId ? assertSection(figma.getNodeById(op.parentNodeId), op.parentNodeId) : assertSection(tempIdMap.get(op.parentTempId || ""), op.parentTempId);
            var movedNode = moved;
            var from = movedNode.absoluteTransform;
            var to = section.absoluteTransform;
            section.appendChild(movedNode);
            movedNode.x = op.x !== void 0 ? op.x : from[0][2] - to[0][2];
            movedNode.y = op.y !== void 0 ? op.y : from[1][2] - to[1][2];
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
          var node;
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
              if (op.itemSpacing !== void 0) frame.itemSpacing = op.itemSpacing;
              if (op.paddingLeft !== void 0) frame.paddingLeft = op.paddingLeft;
              if (op.paddingRight !== void 0) frame.paddingRight = op.paddingRight;
              if (op.paddingTop !== void 0) frame.paddingTop = op.paddingTop;
              if (op.paddingBottom !== void 0) frame.paddingBottom = op.paddingBottom;
              if (op.primaryAxisAlignItems) frame.primaryAxisAlignItems = op.primaryAxisAlignItems;
              if (op.counterAxisAlignItems) frame.counterAxisAlignItems = op.counterAxisAlignItems;
              if (op.clipsContent !== void 0) frame.clipsContent = op.clipsContent;
              if (op.opacity !== void 0) frame.opacity = op.opacity;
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
              if (op.opacity !== void 0) rect.opacity = op.opacity;
              applyFills(rect, op.fills);
              applyImageFill(rect, op.imageBase64, op.imageScaleMode);
              applyStroke(rect, op.stroke);
              node = rect;
              break;
            }
            case "CREATE_ELLIPSE": {
              var ellipse = figma.createEllipse();
              ellipse.resize(op.w || 100, op.h || 100);
              if (op.opacity !== void 0) ellipse.opacity = op.opacity;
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
              yield loadFontWithTimeout({ family: tfamily, style: tstyle });
              textNode.fontName = { family: tfamily, style: tstyle };
              textNode.characters = op.text || "";
              if (op.fontSize) textNode.fontSize = op.fontSize;
              if (op.textAlignHorizontal) textNode.textAlignHorizontal = op.textAlignHorizontal;
              if (op.textAutoResize) textNode.textAutoResize = op.textAutoResize;
              if (op.w !== void 0 && op.h !== void 0) {
                textNode.resize(op.w, op.h);
              } else if (op.w !== void 0) {
                textNode.resize(op.w, textNode.height);
              }
              if (op.lineHeight !== void 0) {
                textNode.lineHeight = { value: op.lineHeight, unit: "PIXELS" };
              }
              if (op.letterSpacing !== void 0) {
                textNode.letterSpacing = { value: op.letterSpacing, unit: "PIXELS" };
              }
              if (op.opacity !== void 0) textNode.opacity = op.opacity;
              applyFills(textNode, op.fills);
              applyStroke(textNode, op.stroke);
              node = textNode;
              break;
            }
            case "CREATE_STICKY": {
              var sticky = figma.createSticky();
              if (op.isWideWidth !== void 0) sticky.isWideWidth = op.isWideWidth;
              if (op.authorVisible !== void 0) sticky.authorVisible = op.authorVisible;
              if (op.opacity !== void 0) sticky.opacity = op.opacity;
              applyFills(sticky, op.fills);
              yield fillNewTextNode(sticky, op);
              node = sticky;
              break;
            }
            case "CREATE_SHAPE_WITH_TEXT": {
              var shape = figma.createShapeWithText();
              if (op.shapeType) shape.shapeType = op.shapeType;
              if (op.w !== void 0 || op.h !== void 0) {
                shape.resize(
                  op.w !== void 0 ? op.w : shape.width,
                  op.h !== void 0 ? op.h : shape.height
                );
              }
              if (op.opacity !== void 0) shape.opacity = op.opacity;
              applyFills(shape, op.fills);
              applyStroke(shape, op.stroke);
              yield fillNewTextNode(shape, op);
              node = shape;
              break;
            }
            case "CREATE_SECTION": {
              var newSection = figma.createSection();
              if (op.w !== void 0 || op.h !== void 0) resizeSection(newSection, op.w, op.h);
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
          if (op.layoutSizingHorizontal || op.layoutSizingVertical) {
            if (op.layoutSizingHorizontal && "layoutSizingHorizontal" in node) {
              node.layoutSizingHorizontal = op.layoutSizingHorizontal;
            }
            if (op.layoutSizingVertical && "layoutSizingVertical" in node) {
              node.layoutSizingVertical = op.layoutSizingVertical;
            }
          } else if (op.op === "CREATE_FRAME" && op.layoutMode && op.layoutMode !== "NONE" && op.w == null && op.h == null) {
            node.layoutSizingHorizontal = "HUG";
            node.layoutSizingVertical = "HUG";
          }
          tempIdMap.set(op.tempId, node);
          resultMap[op.tempId] = node.id;
        } catch (err) {
          reportOpError(jobId, i, op, err);
          return;
        }
      }
      figma.ui.postMessage({
        type: "job-complete",
        jobId,
        result: { tempIdMap: resultMap }
      });
    });
  }
  function serializeNode(node, depth) {
    var data = {
      id: node.id,
      name: node.name,
      type: node.type
    };
    if ("x" in node) data.x = node.x;
    if ("y" in node) data.y = node.y;
    if ("width" in node) data.width = node.width;
    if ("height" in node) data.height = node.height;
    if ("opacity" in node && node.opacity !== 1) {
      data.opacity = node.opacity;
    }
    if ("cornerRadius" in node && node.cornerRadius > 0) {
      data.cornerRadius = node.cornerRadius;
    }
    if ("visible" in node && !node.visible) {
      data.visible = false;
    }
    if ("fills" in node) {
      var fills = node.fills;
      if (fills && fills.length > 0 && fills[0].type === "SOLID") {
        var f = fills[0];
        data.fill = {
          r: Math.round(f.color.r * 1e3) / 1e3,
          g: Math.round(f.color.g * 1e3) / 1e3,
          b: Math.round(f.color.b * 1e3) / 1e3
        };
        if (f.opacity !== void 0 && f.opacity !== 1) {
          data.fill.a = Math.round(f.opacity * 1e3) / 1e3;
        }
      }
    }
    if (node.type === "TEXT") {
      var tn = node;
      data.text = tn.characters;
      if (typeof tn.fontSize === "number") data.fontSize = tn.fontSize;
      if (tn.fontName && typeof tn.fontName !== "symbol") {
        var fn = tn.fontName;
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
    if ("layoutMode" in node) {
      var lm = node.layoutMode;
      if (lm && lm !== "NONE") {
        data.layoutMode = lm;
        data.itemSpacing = node.itemSpacing;
      }
    }
    if ("layoutSizingHorizontal" in node) {
      var lsh = node.layoutSizingHorizontal;
      if (lsh && lsh !== "FIXED") data.layoutSizingHorizontal = lsh;
    }
    if ("layoutSizingVertical" in node) {
      var lsv = node.layoutSizingVertical;
      if (lsv && lsv !== "FIXED") data.layoutSizingVertical = lsv;
    }
    if (depth > 0 && "children" in node) {
      data.children = node.children.map(function(c) {
        return serializeNode(c, depth - 1);
      });
    }
    return data;
  }
  function readNodeTree(requestId, depth) {
    var page = figma.currentPage;
    var tree = serializeNode(page, depth);
    figma.ui.postMessage({
      type: "read-response",
      requestId,
      data: tree
    });
  }
  function takeScreenshot(requestId, nodeId, scale) {
    return __async(this, null, function* () {
      try {
        var node = null;
        if (nodeId) {
          var found = figma.getNodeById(nodeId);
          if (!found) {
            throw new Error("Node '" + nodeId + "' not found");
          }
          if (found.type === "PAGE" || found.type === "DOCUMENT") {
            throw new Error("Cannot export PAGE or DOCUMENT nodes. Specify a frame or layer node ID.");
          }
          node = found;
        } else {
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
        var bytes = yield node.exportAsync({
          format: "PNG",
          constraint: { type: "SCALE", value: scale }
        });
        var binaryStr = "";
        for (var i = 0; i < bytes.length; i++) {
          binaryStr += String.fromCharCode(bytes[i]);
        }
        figma.ui.postMessage({
          type: "screenshot-response",
          requestId,
          binaryStr
        });
      } catch (err) {
        figma.ui.postMessage({
          type: "screenshot-error",
          requestId,
          error: err.message || String(err)
        });
      }
    });
  }
  figma.ui.onmessage = function(msg) {
    if (msg.type === "execute-ops") {
      executeOps(msg.jobId, msg.ops);
    } else if (msg.type === "read-node-tree") {
      readNodeTree(msg.requestId, msg.depth);
    } else if (msg.type === "screenshot-request") {
      takeScreenshot(msg.requestId, msg.nodeId, msg.scale);
    }
  };
})();
