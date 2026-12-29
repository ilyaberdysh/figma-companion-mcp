import pytest

from server.ops_schema import serialize_ops, validate_ops


class TestValidMinimalOps:
    def test_create_frame(self):
        batch = validate_ops([{"op": "CREATE_FRAME", "tempId": "f1"}])
        assert len(batch.ops) == 1
        assert batch.ops[0].op == "CREATE_FRAME"

    def test_create_rectangle(self):
        batch = validate_ops([{"op": "CREATE_RECTANGLE", "tempId": "r1"}])
        assert batch.ops[0].op == "CREATE_RECTANGLE"

    def test_create_ellipse(self):
        batch = validate_ops([{"op": "CREATE_ELLIPSE", "tempId": "e1"}])
        assert batch.ops[0].op == "CREATE_ELLIPSE"

    def test_create_text(self):
        batch = validate_ops([{"op": "CREATE_TEXT", "tempId": "t1", "text": "hello"}])
        assert batch.ops[0].op == "CREATE_TEXT"
        assert batch.ops[0].text == "hello"

    def test_update_node(self):
        batch = validate_ops([{"op": "UPDATE_NODE", "tempId": "u1", "nodeId": "123:456"}])
        assert batch.ops[0].op == "UPDATE_NODE"

    def test_delete_node(self):
        batch = validate_ops([{"op": "DELETE_NODE", "tempId": "d1", "nodeId": "123:456"}])
        assert batch.ops[0].op == "DELETE_NODE"

    def test_duplicate_node(self):
        batch = validate_ops([
            {
                "op": "DUPLICATE_NODE",
                "tempId": "copy1",
                "nodeId": "123:456",
                "name": "Copy",
                "x": 2400,
                "y": 1200,
            }
        ])
        assert batch.ops[0].op == "DUPLICATE_NODE"
        assert batch.ops[0].node_id == "123:456"
        assert batch.ops[0].name == "Copy"
        assert batch.ops[0].x == 2400

    def test_duplicate_node_requires_source_id(self):
        with pytest.raises(ValueError):
            validate_ops([{"op": "DUPLICATE_NODE", "tempId": "copy1"}])


class TestParentReferences:
    def test_parent_temp_id_back_reference(self):
        batch = validate_ops([
            {"op": "CREATE_FRAME", "tempId": "f1"},
            {"op": "CREATE_RECTANGLE", "tempId": "r1", "parentTempId": "f1"},
        ])
        assert batch.ops[1].parent_temp_id == "f1"

    def test_parent_node_id(self):
        batch = validate_ops([
            {"op": "CREATE_RECTANGLE", "tempId": "r1", "parentNodeId": "123:456"},
        ])
        assert batch.ops[0].parent_node_id == "123:456"


class TestSerialization:
    def test_serialize_produces_camel_case(self):
        batch = validate_ops([
            {"op": "CREATE_FRAME", "tempId": "f1", "cornerRadius": 8},
        ])
        result = serialize_ops(batch)
        assert result[0]["tempId"] == "f1"
        assert result[0]["cornerRadius"] == 8
        assert "corner_radius" not in result[0]

    def test_serialize_excludes_none(self):
        batch = validate_ops([{"op": "CREATE_FRAME", "tempId": "f1"}])
        result = serialize_ops(batch)
        assert "parentTempId" not in result[0]
        assert "fills" not in result[0]


class TestFontWeight:
    def test_numeric_400_to_regular(self):
        batch = validate_ops([
            {"op": "CREATE_TEXT", "tempId": "t1", "text": "hi", "fontWeight": 400},
        ])
        assert batch.ops[0].font_weight == "Regular"

    def test_numeric_700_to_bold(self):
        batch = validate_ops([
            {"op": "CREATE_TEXT", "tempId": "t1", "text": "hi", "fontWeight": 700},
        ])
        assert batch.ops[0].font_weight == "Bold"

    def test_string_passthrough(self):
        batch = validate_ops([
            {"op": "CREATE_TEXT", "tempId": "t1", "text": "hi", "fontWeight": "Medium"},
        ])
        assert batch.ops[0].font_weight == "Medium"

    def test_invalid_numeric_rejects(self):
        with pytest.raises(ValueError, match="Invalid numeric fontWeight"):
            validate_ops([
                {"op": "CREATE_TEXT", "tempId": "t1", "text": "hi", "fontWeight": 999},
            ])

    def test_invalid_string_rejects(self):
        with pytest.raises(ValueError, match="Invalid fontWeight"):
            validate_ops([
                {"op": "CREATE_TEXT", "tempId": "t1", "text": "hi", "fontWeight": "SuperHeavy"},
            ])


class TestStrokeAlign:
    def test_normalize_lowercase(self):
        batch = validate_ops([
            {"op": "CREATE_RECTANGLE", "tempId": "r1", "stroke": {"r": 1, "g": 0, "b": 0, "align": "inside"}},
        ])
        assert batch.ops[0].stroke.align == "INSIDE"


class TestInvalidOps:
    def test_color_out_of_range_high(self):
        with pytest.raises(ValueError):
            validate_ops([
                {"op": "CREATE_RECTANGLE", "tempId": "r1", "fills": [{"r": 1.5, "g": 0, "b": 0}]},
            ])

    def test_color_out_of_range_negative(self):
        with pytest.raises(ValueError):
            validate_ops([
                {"op": "CREATE_RECTANGLE", "tempId": "r1", "fills": [{"r": 0, "g": -0.1, "b": 0}]},
            ])

    def test_missing_temp_id(self):
        with pytest.raises(ValueError):
            validate_ops([{"op": "CREATE_FRAME"}])

    def test_unknown_op_type(self):
        with pytest.raises(ValueError, match="invalid op type"):
            validate_ops([{"op": "UNKNOWN_OP", "tempId": "x1"}])

    def test_duplicate_temp_id(self):
        with pytest.raises(ValueError, match="Duplicate tempId"):
            validate_ops([
                {"op": "CREATE_FRAME", "tempId": "f1"},
                {"op": "CREATE_RECTANGLE", "tempId": "f1"},
            ])

    def test_forward_reference(self):
        with pytest.raises(ValueError, match="not found in preceding ops"):
            validate_ops([
                {"op": "CREATE_RECTANGLE", "tempId": "r1", "parentTempId": "f1"},
                {"op": "CREATE_FRAME", "tempId": "f1"},
            ])

    def test_both_parent_ids(self):
        with pytest.raises(ValueError, match="either parentTempId or parentNodeId"):
            validate_ops([
                {"op": "CREATE_FRAME", "tempId": "f1"},
                {"op": "CREATE_RECTANGLE", "tempId": "r1", "parentTempId": "f1", "parentNodeId": "123:456"},
            ])

    def test_batch_over_100(self):
        ops = [{"op": "CREATE_FRAME", "tempId": f"f{i}"} for i in range(101)]
        with pytest.raises(ValueError, match="Too many ops"):
            validate_ops(ops)


class TestDimensionBoundaries:
    def test_width_zero_fails(self):
        with pytest.raises(ValueError):
            validate_ops([{"op": "CREATE_RECTANGLE", "tempId": "r1", "w": 0}])

    def test_width_over_max_fails(self):
        with pytest.raises(ValueError):
            validate_ops([{"op": "CREATE_RECTANGLE", "tempId": "r1", "w": 10001}])

    def test_width_at_max_passes(self):
        batch = validate_ops([{"op": "CREATE_RECTANGLE", "tempId": "r1", "w": 10000}])
        assert batch.ops[0].w == 10000


class TestUpdateNodeFontWeight:
    def test_numeric_normalization(self):
        batch = validate_ops([
            {"op": "UPDATE_NODE", "tempId": "u1", "nodeId": "1:2", "fontWeight": 400},
        ])
        assert batch.ops[0].font_weight == "Regular"

    def test_none_passthrough(self):
        batch = validate_ops([
            {"op": "UPDATE_NODE", "tempId": "u1", "nodeId": "1:2"},
        ])
        assert batch.ops[0].font_weight is None


class TestBoardOps:
    def test_minimal_ops(self):
        batch = validate_ops([
            {"op": "CREATE_SECTION", "tempId": "s"},
            {"op": "CREATE_STICKY", "tempId": "n", "parentTempId": "s"},
            {"op": "CREATE_SHAPE_WITH_TEXT", "tempId": "b", "parentNodeId": "1:2"},
            {"op": "RESIZE_SECTION", "tempId": "z", "nodeId": "1:2", "w": 40000},
            {"op": "MOVE_TO_SECTION", "tempId": "m", "nodeId": "1:3", "parentTempId": "s"},
            {"op": "SET_LOCKED", "tempId": "l", "nodeId": "1:3", "locked": False},
        ])
        result = serialize_ops(batch)
        assert result[1] == {
            "op": "CREATE_STICKY", "tempId": "n", "parentTempId": "s", "x": 0, "y": 0, "text": "",
        }
        assert result[2]["shapeType"] == "SQUARE"
        assert result[4] == {
            "op": "MOVE_TO_SECTION", "tempId": "m", "nodeId": "1:3", "parentTempId": "s",
        }
        assert result[5]["locked"] is False

    def test_sticky_serializes_camel_case(self):
        result = serialize_ops(validate_ops([{
            "op": "CREATE_STICKY", "tempId": "n", "text": "Hi", "fontWeight": 700,
            "textFills": [{"r": 0, "g": 0, "b": 0}], "isWideWidth": True, "authorVisible": False,
        }]))[0]
        assert result["fontWeight"] == "Bold"
        assert result["isWideWidth"] is True
        assert result["authorVisible"] is False
        assert result["textFills"] == [{"r": 0, "g": 0, "b": 0, "a": 1}]

    @pytest.mark.parametrize(("op", "message"), [
        ({"op": "CREATE_STICKY", "w": 300}, "Extra inputs are not permitted"),
        ({"op": "CREATE_SECTION", "opacity": 0.5}, "Extra inputs are not permitted"),
        ({"op": "CREATE_SHAPE_WITH_TEXT", "shapeType": "BLOB"}, "shapeType"),
        ({"op": "CREATE_STICKY", "fontWeight": 750}, "Invalid numeric fontWeight"),
        ({"op": "RESIZE_SECTION", "nodeId": "1:2"}, "needs w, h, or both"),
        ({"op": "RESIZE_SECTION", "nodeId": "1:2", "w": 100001}, "less than or equal to 100000"),
        ({"op": "MOVE_TO_SECTION", "nodeId": "1:2"}, "needs the target section"),
        ({"op": "SET_LOCKED", "nodeId": "1:2"}, "locked"),
    ])
    def test_invalid_fields(self, op, message):
        with pytest.raises(ValueError, match=message):
            validate_ops([{"tempId": "x", **op}])

    def test_move_checks_section_reference(self):
        with pytest.raises(ValueError, match="not found in preceding ops"):
            validate_ops([
                {"op": "MOVE_TO_SECTION", "tempId": "m", "nodeId": "1:2", "parentTempId": "s"},
            ])
        with pytest.raises(ValueError, match="either parentTempId or parentNodeId"):
            validate_ops([
                {"op": "CREATE_SECTION", "tempId": "s"},
                {"op": "MOVE_TO_SECTION", "tempId": "m", "nodeId": "1:2",
                 "parentTempId": "s", "parentNodeId": "1:9"},
            ])


async def test_every_op_is_described_to_agents():
    from pathlib import Path

    from fastmcp import FastMCP

    from server.job_queue import JobQueue
    from server.mcp_tools import register_tools
    from server.ops_schema import _OP_TYPE_MAP

    mcp = FastMCP("test")
    register_tools(mcp, JobQueue())
    description = (await mcp.get_tool("enqueue_ops")).description
    root = Path(__file__).parent.parent
    readmes = [(root / name).read_text(encoding="utf-8") for name in ("README.md", "README.ru.md")]
    for op in _OP_TYPE_MAP:
        assert op in description
        assert all(f"| `{op}`" in readme for readme in readmes)
