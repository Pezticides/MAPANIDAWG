"""Check preliminary graph nodes, edges, and paths for structural problems."""
from __future__ import annotations

import argparse
import json
import math
from pathlib import Path

import networkx as nx


def is_valid_local_coordinate(value: object) -> bool:
    if not isinstance(value, dict):
        return False
    x = value.get("x")
    y = value.get("y")
    return (
        isinstance(x, (int, float))
        and isinstance(y, (int, float))
        and math.isfinite(float(x))
        and math.isfinite(float(y))
        and x >= 0
        and y >= 0
    )


def is_valid_geo_coordinate(value: object) -> bool:
    if not isinstance(value, dict):
        return False
    latitude = value.get("latitude")
    longitude = value.get("longitude")
    return (
        isinstance(latitude, (int, float))
        and isinstance(longitude, (int, float))
        and math.isfinite(float(latitude))
        and math.isfinite(float(longitude))
        and -90 <= latitude <= 90
        and -180 <= longitude <= 180
    )


def validate_graph(data: dict) -> dict:
    errors: list[str] = []
    nodes = data.get("nodes")
    edges = data.get("edges")

    if not isinstance(nodes, list):
        return {"valid": False, "errors": ["nodes must be a list"]}
    if not isinstance(edges, list):
        return {"valid": False, "errors": ["edges must be a list"]}

    node_ids: set[str] = set()
    for node in nodes:
        if not isinstance(node, dict):
            errors.append("node must be an object")
            continue

        node_id = node.get("id")
        if not isinstance(node_id, str) or not node_id:
            errors.append("node has a missing or invalid id")
        elif node_id in node_ids:
            errors.append(f"duplicate node id: {node_id}")
        else:
            node_ids.add(node_id)

        for field in ("verified", "estimated", "confidence", "sourceScreenshotIds"):
            if field not in node:
                errors.append(f"node {node_id or '<unknown>'} missing {field}")

        if "localCoordinate" not in node and "coordinate" not in node:
            errors.append(f"node {node_id or '<unknown>'} missing coordinates")
        if "localCoordinate" in node and not is_valid_local_coordinate(
            node["localCoordinate"]
        ):
            errors.append(f"node {node_id or '<unknown>'} has invalid local coordinates")
        if "coordinate" in node and not is_valid_geo_coordinate(node["coordinate"]):
            errors.append(f"node {node_id or '<unknown>'} has invalid geographic coordinates")

    network = nx.Graph()
    network.add_nodes_from(node_ids)
    edge_ids: set[str] = set()
    endpoint_pairs: set[tuple[str, str]] = set()

    for edge in edges:
        if not isinstance(edge, dict):
            errors.append("edge must be an object")
            continue

        edge_id = edge.get("id")
        if not isinstance(edge_id, str) or not edge_id:
            errors.append("edge has a missing or invalid id")
        elif edge_id in edge_ids:
            errors.append(f"duplicate edge id: {edge_id}")
        else:
            edge_ids.add(edge_id)

        start_id = edge.get("startNodeId")
        end_id = edge.get("endNodeId")
        if start_id not in node_ids:
            errors.append(f"edge {edge_id or '<unknown>'} references missing start node")
        if end_id not in node_ids:
            errors.append(f"edge {edge_id or '<unknown>'} references missing end node")

        for field in (
            "distanceMeters",
            "restricted",
            "accessible",
            "direction",
            "verified",
            "estimated",
            "confidence",
            "sourceScreenshotIds",
        ):
            if field not in edge:
                errors.append(f"edge {edge_id or '<unknown>'} missing {field}")

        distance = edge.get("distanceMeters")
        pixel_length = edge.get("pixelLength")
        if distance is not None:
            if (
                not isinstance(distance, (int, float))
                or (isinstance(distance, float) and not math.isfinite(distance))
                or distance <= 0
            ):
                errors.append(
                    f"edge {edge_id or '<unknown>'} has zero or invalid distanceMeters"
                )
        if (
            not isinstance(pixel_length, (int, float))
            or (isinstance(pixel_length, float) and not math.isfinite(pixel_length))
            or pixel_length <= 0
        ):
            errors.append(
                f"edge {edge_id or '<unknown>'} has zero or invalid pixelLength"
            )

        if edge.get("estimated") is not True:
            errors.append(
                f"edge {edge_id or '<unknown>'} must be marked estimated"
            )
        if edge.get("verified") is not False:
            errors.append(
                f"edge {edge_id or '<unknown>'} must be marked unverified"
            )
        if edge.get("confidence") not in {"low", "medium", "high"}:
            errors.append(
                f"edge {edge_id or '<unknown>'} has invalid confidence"
            )

        if start_id in node_ids and end_id in node_ids:
            network.add_edge(start_id, end_id)
            pair = tuple(sorted((str(start_id), str(end_id))))
            if pair in endpoint_pairs:
                errors.append(
                    f"duplicate edge endpoints: {start_id} <-> {end_id}"
                )
            endpoint_pairs.add(pair)

    components = (
        list(nx.connected_components(network))
        if nodes
        else []
    )
    disconnected = [
        component
        for component in components
        if len(component) > 1
    ]

    return {
        "valid": not errors,
        "errors": errors,
        "nodeCount": len(nodes),
        "edgeCount": len(edges),
        "duplicateNodeCount": len(nodes) - len(node_ids),
        "duplicateEdgeCount": len(edges) - len(edge_ids),
        "componentCount": len(components),
        "disconnectedComponents": [
            sorted(component) for component in disconnected
        ],
    }


def validate_paths(graph: dict, paths: dict) -> dict:
    errors: list[str] = []
    nodes = {
        node["id"]: node
        for node in graph.get("nodes", [])
        if isinstance(node, dict) and isinstance(node.get("id"), str)
    }

    path_list = paths.get("paths")
    if not isinstance(path_list, list):
        return {"valid": False, "errors": ["paths must be a list"]}

    path_names: set[str] = set()
    for path in path_list:
        if not isinstance(path, dict):
            errors.append("path must be an object")
            continue

        name = path.get("name")
        if not isinstance(name, str) or not name:
            errors.append("path has a missing or invalid name")
        elif name in path_names:
            errors.append(f"duplicate path name: {name}")
        else:
            path_names.add(name)

        for field in (
            "nodeIds",
            "estimated",
            "verified",
            "confidence",
            "sourceScreenshotIds",
        ):
            if field not in path:
                errors.append(f"path {name or '<unknown>'} missing {field}")

        if path.get("estimated") is not True:
            errors.append(f"path {name or '<unknown>'} must be marked estimated")
        if path.get("verified") is not False:
            errors.append(f"path {name or '<unknown>'} must be marked unverified")
        if path.get("confidence") not in {"low", "medium", "high"}:
            errors.append(f"path {name or '<unknown>'} has invalid confidence")

        for node_id in path.get("nodeIds", []):
            if node_id not in nodes:
                errors.append(
                    f"path {name or '<unknown>'} references missing node {node_id}"
                )

    return {
        "valid": not errors,
        "errors": errors,
        "pathCount": len(path_list),
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "graph",
        nargs="?",
        default="../mapa/src/data/navigation/campusGraph.json",
    )
    parser.add_argument(
        "--paths",
        default="../mapa/src/data/navigation/campusPaths.json",
    )
    args = parser.parse_args()

    root = Path(__file__).resolve().parent
    graph_path = (root / args.graph).resolve()
    data = json.loads(graph_path.read_text(encoding="utf-8"))
    result = validate_graph(data)
    paths_path = (root / args.paths).resolve()
    paths = json.loads(paths_path.read_text(encoding="utf-8"))
    path_result = validate_paths(data, paths)
    print(json.dumps({"graph": result, "paths": path_result}, indent=2))
    if not result["valid"] or not path_result["valid"]:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
