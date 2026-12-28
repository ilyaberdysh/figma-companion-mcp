from typing import Literal

from pydantic import BaseModel, Field, field_validator, model_validator

# Numeric font weight -> Figma string name mapping
FONT_WEIGHT_MAP: dict[int, str] = {
    100: "Thin",
    200: "Extra Light",
    300: "Light",
    400: "Regular",
    500: "Medium",
    600: "Semi Bold",
    700: "Bold",
    800: "Extra Bold",
    900: "Black",
}

VALID_FONT_WEIGHTS = set(FONT_WEIGHT_MAP.values())


class Fill(BaseModel):
    r: float = Field(ge=0, le=1)
    g: float = Field(ge=0, le=1)
    b: float = Field(ge=0, le=1)
    a: float = Field(default=1, ge=0, le=1)


class Stroke(BaseModel):
    r: float = Field(ge=0, le=1)
    g: float = Field(ge=0, le=1)
    b: float = Field(ge=0, le=1)
    a: float = Field(default=1, ge=0, le=1)
    weight: float = Field(default=1, ge=0, le=100)
    align: Literal["INSIDE", "OUTSIDE", "CENTER"] = "INSIDE"

    @field_validator("align", mode="before")
    @classmethod
    def normalize_align(cls, v: str) -> str:
        if isinstance(v, str):
            return v.upper()
        return v


class ShadowColor(BaseModel):
    r: float = Field(ge=0, le=1)
    g: float = Field(ge=0, le=1)
    b: float = Field(ge=0, le=1)
    a: float = Field(default=0.25, ge=0, le=1)


class ShadowOffset(BaseModel):
    x: float = Field(default=0, ge=-1000, le=1000)
    y: float = Field(default=4, ge=-1000, le=1000)


class DropShadow(BaseModel):
    color: ShadowColor = Field(default_factory=lambda: ShadowColor(r=0, g=0, b=0, a=0.25))
    offset: ShadowOffset = Field(default_factory=lambda: ShadowOffset(x=0, y=4))
    radius: float = Field(default=4, ge=0, le=1000)


LayoutSizing = Literal["FIXED", "HUG", "FILL"]

ShapeType = Literal[
    "SQUARE", "ELLIPSE", "ROUNDED_RECTANGLE", "DIAMOND", "TRIANGLE_UP", "TRIANGLE_DOWN",
    "PARALLELOGRAM_RIGHT", "PARALLELOGRAM_LEFT", "ENG_DATABASE", "ENG_QUEUE", "ENG_FILE",
    "ENG_FOLDER", "TRAPEZOID", "PREDEFINED_PROCESS", "SHIELD", "DOCUMENT_SINGLE",
    "DOCUMENT_MULTIPLE", "MANUAL_INPUT", "HEXAGON", "CHEVRON", "PENTAGON", "OCTAGON", "STAR",
    "PLUS", "ARROW_LEFT", "ARROW_RIGHT", "SUMMING_JUNCTION", "OR", "SPEECH_BUBBLE",
    "INTERNAL_STORAGE",
]


def parse_font_weight(v: str | int) -> str:
    if isinstance(v, (int, float)):
        n = int(v)
        if n in FONT_WEIGHT_MAP:
            return FONT_WEIGHT_MAP[n]
        raise ValueError(
            f"Invalid numeric fontWeight {n}. "
            f"Use one of: {', '.join(f'{k} ({v})' for k, v in sorted(FONT_WEIGHT_MAP.items()))}"
        )
    if v not in VALID_FONT_WEIGHTS:
        raise ValueError(
            f"Invalid fontWeight '{v}'. "
            f"Use one of: {', '.join(sorted(VALID_FONT_WEIGHTS))} "
            f"or numeric: {', '.join(str(k) for k in sorted(FONT_WEIGHT_MAP))}"
        )
    return v


class BaseOp(BaseModel):
    temp_id: str = Field(alias="tempId")
    parent_temp_id: str | None = Field(default=None, alias="parentTempId")
    parent_node_id: str | None = Field(default=None, alias="parentNodeId")
    name: str | None = None
    # Presentation boards commonly sit far from the page origin in large Figma files.
    x: float = Field(default=0, ge=-100000, le=100000)
    y: float = Field(default=0, ge=-100000, le=100000)
    fills: list[Fill] | None = None
    # JPEG/PNG bytes encoded as base64 for local image fills in the Figma plugin.
    image_base64: str | None = Field(default=None, alias="imageBase64")
    image_scale_mode: Literal["FILL", "FIT", "CROP", "TILE"] = Field(
        default="FILL", alias="imageScaleMode"
    )
    stroke: Stroke | None = None
    opacity: float = Field(default=1, ge=0, le=1)
    layout_sizing_horizontal: LayoutSizing | None = Field(
        default=None, alias="layoutSizingHorizontal"
    )
    layout_sizing_vertical: LayoutSizing | None = Field(
        default=None, alias="layoutSizingVertical"
    )

    model_config = {"populate_by_name": True}


class CreateFrameOp(BaseOp):
    op: Literal["CREATE_FRAME"]
    w: float | None = Field(default=None, gt=0, le=10000, alias="w")
    h: float | None = Field(default=None, gt=0, le=10000, alias="h")
    corner_radius: float = Field(default=0, ge=0, le=1000, alias="cornerRadius")
    layout_mode: Literal["NONE", "HORIZONTAL", "VERTICAL"] = Field(
        default="NONE", alias="layoutMode"
    )
    item_spacing: float = Field(default=0, ge=0, le=10000, alias="itemSpacing")
    padding_left: float = Field(default=0, ge=0, le=10000, alias="paddingLeft")
    padding_right: float = Field(default=0, ge=0, le=10000, alias="paddingRight")
    padding_top: float = Field(default=0, ge=0, le=10000, alias="paddingTop")
    padding_bottom: float = Field(default=0, ge=0, le=10000, alias="paddingBottom")
    primary_axis_align: Literal["MIN", "CENTER", "MAX", "SPACE_BETWEEN"] = Field(
        default="MIN", alias="primaryAxisAlignItems"
    )
    counter_axis_align: Literal["MIN", "CENTER", "MAX"] = Field(
        default="MIN", alias="counterAxisAlignItems"
    )
    clips_content: bool = Field(default=False, alias="clipsContent")
    drop_shadow: DropShadow | None = Field(default=None, alias="dropShadow")


class CreateRectangleOp(BaseOp):
    op: Literal["CREATE_RECTANGLE"]
    w: float = Field(default=100, gt=0, le=10000, alias="w")
    h: float = Field(default=100, gt=0, le=10000, alias="h")
    corner_radius: float = Field(default=0, ge=0, le=1000, alias="cornerRadius")

    @model_validator(mode="after")
    def reject_hug(self) -> "CreateRectangleOp":
        for axis, val in [("Horizontal", self.layout_sizing_horizontal),
                          ("Vertical", self.layout_sizing_vertical)]:
            if val == "HUG":
                raise ValueError(
                    f"layoutSizing{axis} 'HUG' is not valid on rectangles "
                    "(only frames and text can hug contents)"
                )
        return self


class CreateEllipseOp(BaseOp):
    op: Literal["CREATE_ELLIPSE"]
    w: float = Field(default=100, gt=0, le=10000, alias="w")
    h: float = Field(default=100, gt=0, le=10000, alias="h")

    @model_validator(mode="after")
    def reject_hug(self) -> "CreateEllipseOp":
        for axis, val in [("Horizontal", self.layout_sizing_horizontal),
                          ("Vertical", self.layout_sizing_vertical)]:
            if val == "HUG":
                raise ValueError(
                    f"layoutSizing{axis} 'HUG' is not valid on ellipses "
                    "(only frames and text can hug contents)"
                )
        return self


class CreateTextOp(BaseOp):
    op: Literal["CREATE_TEXT"]
    text: str
    font_size: float = Field(default=16, ge=1, le=1000, alias="fontSize")
    font_family: str = Field(default="Inter", alias="fontFamily")
    font_weight: str = Field(default="Regular", alias="fontWeight")
    text_align_horizontal: Literal["LEFT", "CENTER", "RIGHT", "JUSTIFIED"] = Field(
        default="LEFT", alias="textAlignHorizontal"
    )
    text_auto_resize: Literal["NONE", "WIDTH_AND_HEIGHT", "HEIGHT", "TRUNCATE"] = Field(
        default="WIDTH_AND_HEIGHT", alias="textAutoResize"
    )
    w: float | None = Field(default=None, gt=0, le=10000, alias="w")
    h: float | None = Field(default=None, gt=0, le=10000, alias="h")
    line_height: float | None = Field(default=None, ge=1, le=10000, alias="lineHeight")
    letter_spacing: float | None = Field(default=None, ge=-100, le=100, alias="letterSpacing")

    @field_validator("font_weight", mode="before")
    @classmethod
    def normalize_font_weight(cls, v: str | int) -> str:
        return parse_font_weight(v)


class UpdateNodeOp(BaseModel):
    """Update properties of an existing Figma node by its real node ID."""
    op: Literal["UPDATE_NODE"]
    temp_id: str = Field(alias="tempId")
    node_id: str = Field(alias="nodeId")
    name: str | None = None
    x: float | None = None
    y: float | None = None
    w: float | None = Field(default=None, gt=0, le=10000)
    h: float | None = Field(default=None, gt=0, le=10000)
    fills: list[Fill] | None = None
    # Enables the local companion to replace a shape fill without the official MCP.
    image_base64: str | None = Field(default=None, alias="imageBase64")
    image_scale_mode: Literal["FILL", "FIT", "CROP", "TILE"] = Field(
        default="FILL", alias="imageScaleMode"
    )
    stroke: Stroke | None = None
    opacity: float | None = Field(default=None, ge=0, le=1)
    corner_radius: float | None = Field(default=None, ge=0, le=1000, alias="cornerRadius")
    text: str | None = None
    font_size: float | None = Field(default=None, ge=1, le=1000, alias="fontSize")
    font_family: str | None = Field(default=None, alias="fontFamily")
    font_weight: str | None = Field(default=None, alias="fontWeight")
    visible: bool | None = None
    layout_sizing_horizontal: LayoutSizing | None = Field(
        default=None, alias="layoutSizingHorizontal"
    )
    layout_sizing_vertical: LayoutSizing | None = Field(
        default=None, alias="layoutSizingVertical"
    )

    model_config = {"populate_by_name": True}

    @field_validator("font_weight", mode="before")
    @classmethod
    def normalize_font_weight(cls, v):
        if v is None:
            return v
        if isinstance(v, (int, float)):
            n = int(v)
            if n in FONT_WEIGHT_MAP:
                return FONT_WEIGHT_MAP[n]
            raise ValueError(f"Invalid numeric fontWeight {n}")
        return v


class DeleteNodeOp(BaseModel):
    """Delete an existing Figma node by its real node ID."""
    op: Literal["DELETE_NODE"]
    temp_id: str = Field(alias="tempId")
    node_id: str = Field(alias="nodeId")

    model_config = {"populate_by_name": True}


class DuplicateNodeOp(BaseModel):
    """Clone an existing Figma scene node and optionally reposition/rename it."""
    op: Literal["DUPLICATE_NODE"]
    temp_id: str = Field(alias="tempId")
    node_id: str = Field(alias="nodeId")
    name: str | None = None
    x: float | None = Field(default=None, ge=-100000, le=100000)
    y: float | None = Field(default=None, ge=-100000, le=100000)

    model_config = {"populate_by_name": True}


class BoardOp(BaseModel):
    """Base for board ops. Unknown fields are rejected, not silently dropped."""
    temp_id: str = Field(alias="tempId")

    model_config = {"populate_by_name": True, "extra": "forbid"}


class BoardCreateOp(BoardOp):
    parent_temp_id: str | None = Field(default=None, alias="parentTempId")
    parent_node_id: str | None = Field(default=None, alias="parentNodeId")
    name: str | None = None
    x: float = Field(default=0, ge=-100000, le=100000)
    y: float = Field(default=0, ge=-100000, le=100000)
    fills: list[Fill] | None = None


class BoardTextOp(BoardCreateOp):
    text: str = ""
    text_fills: list[Fill] | None = Field(default=None, alias="textFills")
    font_size: float | None = Field(default=None, ge=1, le=1000, alias="fontSize")
    font_family: str | None = Field(default=None, alias="fontFamily")
    font_weight: str | None = Field(default=None, alias="fontWeight")
    opacity: float | None = Field(default=None, ge=0, le=1)

    @field_validator("font_weight", mode="before")
    @classmethod
    def normalize_font_weight(cls, v: str | int | None) -> str | None:
        return None if v is None else parse_font_weight(v)


class CreateStickyOp(BoardTextOp):
    """FigJam only. A sticky has a fixed size, so there is no w or h."""
    op: Literal["CREATE_STICKY"]
    is_wide_width: bool | None = Field(default=None, alias="isWideWidth")
    author_visible: bool | None = Field(default=None, alias="authorVisible")


class CreateShapeWithTextOp(BoardTextOp):
    """FigJam only."""
    op: Literal["CREATE_SHAPE_WITH_TEXT"]
    shape_type: ShapeType = Field(default="SQUARE", alias="shapeType")
    w: float | None = Field(default=None, gt=0, le=10000)
    h: float | None = Field(default=None, gt=0, le=10000)
    stroke: Stroke | None = None


class CreateSectionOp(BoardCreateOp):
    op: Literal["CREATE_SECTION"]
    # One section can hold a whole board, so the limit is wider than for other nodes.
    w: float | None = Field(default=None, gt=0, le=100000)
    h: float | None = Field(default=None, gt=0, le=100000)


class ResizeSectionOp(BoardOp):
    op: Literal["RESIZE_SECTION"]
    node_id: str = Field(alias="nodeId")
    w: float | None = Field(default=None, gt=0, le=100000)
    h: float | None = Field(default=None, gt=0, le=100000)

    @model_validator(mode="after")
    def require_size(self) -> "ResizeSectionOp":
        if self.w is None and self.h is None:
            raise ValueError("RESIZE_SECTION needs w, h, or both")
        return self


class MoveToSectionOp(BoardOp):
    op: Literal["MOVE_TO_SECTION"]
    node_id: str = Field(alias="nodeId")
    parent_temp_id: str | None = Field(default=None, alias="parentTempId")
    parent_node_id: str | None = Field(default=None, alias="parentNodeId")
    x: float | None = Field(default=None, ge=-100000, le=100000)
    y: float | None = Field(default=None, ge=-100000, le=100000)

    @model_validator(mode="after")
    def require_section(self) -> "MoveToSectionOp":
        if not self.parent_temp_id and not self.parent_node_id:
            raise ValueError(
                "MOVE_TO_SECTION needs the target section in parentNodeId or parentTempId"
            )
        return self


class SetLockedOp(BoardOp):
    op: Literal["SET_LOCKED"]
    node_id: str = Field(alias="nodeId")
    locked: bool


Op = (
    CreateFrameOp
    | CreateRectangleOp
    | CreateEllipseOp
    | CreateTextOp
    | UpdateNodeOp
    | DeleteNodeOp
    | DuplicateNodeOp
    | CreateStickyOp
    | CreateShapeWithTextOp
    | CreateSectionOp
    | ResizeSectionOp
    | MoveToSectionOp
    | SetLockedOp
)


class OpsBatch(BaseModel):
    ops: list[Op]

    @model_validator(mode="after")
    def validate_ops(self) -> "OpsBatch":
        if len(self.ops) > 100:
            raise ValueError(f"Too many ops: {len(self.ops)} (max 100)")

        seen_ids: set[str] = set()
        for i, op in enumerate(self.ops):
            tid = op.temp_id
            if tid in seen_ids:
                raise ValueError(f"Duplicate tempId '{tid}' at op index {i}")
            seen_ids.add(tid)

            # Only check parent refs on ops that have them
            if isinstance(
                op, (UpdateNodeOp, DeleteNodeOp, DuplicateNodeOp, ResizeSectionOp, SetLockedOp)
            ):
                continue

            if op.parent_temp_id and op.parent_node_id:
                raise ValueError(
                    f"Op index {i}: specify either parentTempId or parentNodeId, not both"
                )

            ptid = op.parent_temp_id
            if ptid is not None and ptid not in seen_ids:
                raise ValueError(
                    f"Op index {i}: parentTempId '{ptid}' not found in preceding ops"
                )

        return self


_OP_TYPE_MAP: dict[str, type] = {
    "CREATE_FRAME": CreateFrameOp,
    "CREATE_RECTANGLE": CreateRectangleOp,
    "CREATE_ELLIPSE": CreateEllipseOp,
    "CREATE_TEXT": CreateTextOp,
    "UPDATE_NODE": UpdateNodeOp,
    "DELETE_NODE": DeleteNodeOp,
    "DUPLICATE_NODE": DuplicateNodeOp,
    "CREATE_STICKY": CreateStickyOp,
    "CREATE_SHAPE_WITH_TEXT": CreateShapeWithTextOp,
    "CREATE_SECTION": CreateSectionOp,
    "RESIZE_SECTION": ResizeSectionOp,
    "MOVE_TO_SECTION": MoveToSectionOp,
    "SET_LOCKED": SetLockedOp,
}


def validate_ops(raw_ops: list[dict]) -> OpsBatch:
    """Validate raw op dicts with clear per-op errors instead of Pydantic union noise."""
    parsed = []
    for i, raw in enumerate(raw_ops):
        op_type = raw.get("op")
        if not op_type or op_type not in _OP_TYPE_MAP:
            valid = ", ".join(_OP_TYPE_MAP)
            raise ValueError(f"Op {i}: invalid op type '{op_type}'. Must be one of: {valid}")
        cls = _OP_TYPE_MAP[op_type]
        try:
            parsed.append(cls(**raw))
        except Exception as e:
            raise ValueError(f"Op {i} ({op_type}, tempId={raw.get('tempId', '?')}): {e}") from None

    batch = OpsBatch.model_construct(ops=parsed)
    batch.validate_ops()
    return batch


def serialize_ops(batch: OpsBatch) -> list[dict]:
    """Serialize validated ops back to dicts using camelCase aliases."""
    return [op.model_dump(by_alias=True, exclude_none=True) for op in batch.ops]
