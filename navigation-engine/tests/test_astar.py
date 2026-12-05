"""Test A* route selection and expected failures on the sample graph."""
import json
from pathlib import Path

import pytest

from astar import find_astar_route, RouteNotFoundError
from graph_model import CampusGraph, Node


FIXTURE = Path(__file__).parent / "fixtures" / "test_graph.json"


def load_graph() -> CampusGraph:
    return CampusGraph.from_dict(json.loads(FIXTURE.read_text(encoding="utf-8")))


def test_find_connected_route():
    route = find_astar_route(load_graph(), "A", "D")
    assert route["nodeIds"] == ["A", "D"]
    assert route["distanceMeters"] == 45.0


def test_restricted_edge_is_avoided():
    graph = load_graph()
    route = find_astar_route(graph, "A", "C")
    assert "B" not in route["nodeIds"]
    assert route["nodeIds"] == ["A", "D", "C"]


def test_accessible_route_uses_alternative():
    graph = load_graph()
    route = find_astar_route(
        graph,
        "A",
        "C",
        accessible_only=True,
    )
    assert route["nodeIds"] == ["A", "D", "C"]


def test_disconnected_destination_is_rejected():
    graph = load_graph()
    graph.nodes["X"] = Node(
        id="X",
        latitude=8.486,
        longitude=124.657,
        node_type="walkway",
        verified=True,
    )
    with pytest.raises(RouteNotFoundError):
        find_astar_route(graph, "A", "X")
