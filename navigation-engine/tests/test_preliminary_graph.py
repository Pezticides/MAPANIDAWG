"""Test validation of the preliminary graph and its configured paths."""
import json
from pathlib import Path

from validate_preliminary_graph import validate_graph, validate_paths


GRAPH = (
    Path(__file__).resolve().parents[2]
    / "mapa"
    / "src"
    / "data"
    / "navigation"
    / "campusGraph.json"
)


def test_preliminary_traced_graph_is_valid():
    data = json.loads(GRAPH.read_text(encoding="utf-8"))
    result = validate_graph(data)
    assert result["valid"]
    assert result["nodeCount"] == 28
    assert result["edgeCount"] == 28


def test_duplicate_and_invalid_references_are_rejected():
    data = {
        "nodes": [
            {
                "id": "n1",
                "localCoordinate": {"x": 10, "y": 20},
                "verified": False,
                "estimated": True,
                "confidence": "low",
                "sourceScreenshotIds": ["standard-map"],
            },
            {
                "id": "n1",
                "localCoordinate": {"x": 11, "y": 21},
                "verified": False,
                "estimated": True,
                "confidence": "low",
                "sourceScreenshotIds": ["standard-map"],
            },
        ],
        "edges": [
            {
                "id": "e1",
                "startNodeId": "n1",
                "endNodeId": "missing",
                "distanceMeters": 0,
                "restricted": False,
                "accessible": True,
                "direction": "bidirectional",
                "verified": False,
                "estimated": True,
                "confidence": "low",
                "sourceScreenshotIds": ["standard-map"],
            }
        ],
    }
    result = validate_graph(data)
    assert not result["valid"]
    assert any("duplicate node id" in error for error in result["errors"])
    assert any("missing end node" in error for error in result["errors"])
    assert any("distanceMeters" in error for error in result["errors"])


def test_local_trace_assets_are_estimated_and_unverified():
    data = json.loads(GRAPH.read_text(encoding="utf-8"))
    assert data["status"] == "preliminary-uncalibrated"
    assert len(data["nodes"]) == 28
    assert len(data["edges"]) == 28
    assert all(node["estimated"] is True for node in data["nodes"])
    assert all(node["verified"] is False for node in data["nodes"])
    assert all(edge["estimated"] is True for edge in data["edges"])
    assert all(edge["verified"] is False for edge in data["edges"])
    assert data["buildingEntrances"] == []

    paths = json.loads(
        GRAPH.with_name("campusPaths.json").read_text(encoding="utf-8")
    )
    assert validate_paths(data, paths)["valid"]
