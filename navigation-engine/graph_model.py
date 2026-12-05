"""Define graph records and geographic distance helpers for the toolkit."""
from __future__ import annotations

from dataclasses import dataclass, field
import math
from typing import Iterable

import networkx as nx
from shapely.geometry import LineString


EARTH_RADIUS_METERS = 6_371_008.8


def haversine_meters(
    latitude_a: float,
    longitude_a: float,
    latitude_b: float,
    longitude_b: float,
) -> float:
    lat1 = math.radians(latitude_a)
    lat2 = math.radians(latitude_b)
    delta_lat = math.radians(latitude_b - latitude_a)
    delta_lon = math.radians(longitude_b - longitude_a)

    value = (
        math.sin(delta_lat / 2) ** 2
        + math.cos(lat1) * math.cos(lat2) * math.sin(delta_lon / 2) ** 2
    )
    return EARTH_RADIUS_METERS * 2 * math.atan2(
        math.sqrt(value),
        math.sqrt(1 - value),
    )


@dataclass(frozen=True)
class Node:
    id: str
    latitude: float
    longitude: float
    node_type: str
    associated_building_id: str | None = None
    verified: bool = False

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "latitude": self.latitude,
            "longitude": self.longitude,
            "nodeType": self.node_type,
            "associatedBuildingId": self.associated_building_id,
            "verified": self.verified,
        }

    @classmethod
    def from_dict(cls, data: dict) -> "Node":
        return cls(
            id=data["id"],
            latitude=float(data["latitude"]),
            longitude=float(data["longitude"]),
            node_type=data.get("nodeType", data.get("node_type", "walkway")),
            associated_building_id=data.get("associatedBuildingId"),
            verified=bool(data.get("verified", False)),
        )


@dataclass(frozen=True)
class Edge:
    id: str
    start_node_id: str
    end_node_id: str
    geometry: list[list[float]]
    length_meters: float
    restricted: bool = False
    accessible: bool = True
    direction: str = "bidirectional"
    verified: bool = False

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "startNodeId": self.start_node_id,
            "endNodeId": self.end_node_id,
            "geometry": self.geometry,
            "lengthMeters": round(self.length_meters, 3),
            "restrictions": {
                "restricted": self.restricted,
                "accessible": self.accessible,
                "direction": self.direction,
            },
            "verified": self.verified,
        }

    @classmethod
    def from_dict(cls, data: dict) -> "Edge":
        restrictions = data.get("restrictions", {})
        return cls(
            id=data["id"],
            start_node_id=data["startNodeId"],
            end_node_id=data["endNodeId"],
            geometry=data["geometry"],
            length_meters=float(
                data.get("lengthMeters", data.get("length_meters", 0))
            ),
            restricted=bool(restrictions.get("restricted", False)),
            accessible=bool(restrictions.get("accessible", True)),
            direction=restrictions.get("direction", "bidirectional"),
            verified=bool(data.get("verified", False)),
        )


@dataclass
class CampusGraph:
    nodes: dict[str, Node] = field(default_factory=dict)
    edges: list[Edge] = field(default_factory=list)
    graph_status: str = "unverified"

    def add_node(self, node: Node) -> None:
        if node.id in self.nodes:
            raise ValueError(f"Duplicate node ID: {node.id}")
        self.nodes[node.id] = node

    def add_edge(self, edge: Edge) -> None:
        if edge.start_node_id not in self.nodes:
            raise ValueError(f"Unknown start node: {edge.start_node_id}")
        if edge.end_node_id not in self.nodes:
            raise ValueError(f"Unknown end node: {edge.end_node_id}")
        if edge.direction not in {"bidirectional", "forward", "reverse"}:
            raise ValueError(f"Invalid edge direction: {edge.direction}")
        self.edges.append(edge)

    def to_dict(self) -> dict:
        return {
            "schemaVersion": 1,
            "graphStatus": self.graph_status,
            "coordinateSystem": "EPSG:4326",
            "nodes": [node.to_dict() for node in self.nodes.values()],
            "edges": [edge.to_dict() for edge in self.edges],
        }

    @classmethod
    def from_dict(cls, data: dict) -> "CampusGraph":
        graph = cls(graph_status=data.get("graphStatus", "unverified"))
        for node_data in data["nodes"]:
            graph.add_node(Node.from_dict(node_data))
        for edge_data in data["edges"]:
            graph.add_edge(Edge.from_dict(edge_data))
        return graph

    def to_networkx(
        self,
        *,
        accessible_only: bool = False,
        avoid_restricted: bool = True,
    ) -> nx.DiGraph:
        network = nx.DiGraph()
        for node in self.nodes.values():
            network.add_node(node.id, **node.to_dict())

        for edge in self.edges:
            if avoid_restricted and edge.restricted:
                continue
            if accessible_only and not edge.accessible:
                continue

            directions = (
                ("forward", edge.end_node_id)
                if edge.direction == "forward"
                else ("reverse", edge.start_node_id)
                if edge.direction == "reverse"
                else None
            )

            if directions is None:
                network.add_edge(
                    edge.start_node_id,
                    edge.end_node_id,
                    edge_id=edge.id,
                    length=edge.length_meters,
                    data=edge,
                )
                network.add_edge(
                    edge.end_node_id,
                    edge.start_node_id,
                    edge_id=edge.id,
                    length=edge.length_meters,
                    data=edge,
                )
            elif directions[0] == "forward":
                network.add_edge(
                    edge.start_node_id,
                    edge.end_node_id,
                    edge_id=edge.id,
                    length=edge.length_meters,
                    data=edge,
                )
            else:
                network.add_edge(
                    edge.end_node_id,
                    edge.start_node_id,
                    edge_id=edge.id,
                    length=edge.length_meters,
                    data=edge,
                )
        return network


def validate_geometry(edge: Edge) -> list[str]:
    errors: list[str] = []
    if len(edge.geometry) < 2:
        errors.append(f"Edge {edge.id} has fewer than two geometry points")
        return errors

    line = LineString([(point[1], point[0]) for point in edge.geometry])
    if not line.is_valid:
        errors.append(f"Edge {edge.id} has invalid Shapely geometry")
    if line.length <= 0:
        errors.append(f"Edge {edge.id} has zero-length geometry")
    return errors


def validate_graph(graph: CampusGraph) -> dict:
    errors: list[str] = []
    for edge in graph.edges:
        errors.extend(validate_geometry(edge))
        if edge.start_node_id not in graph.nodes:
            errors.append(f"Edge {edge.id} references missing start node")
        if edge.end_node_id not in graph.nodes:
            errors.append(f"Edge {edge.id} references missing end node")
        if edge.length_meters <= 0:
            errors.append(f"Edge {edge.id} has invalid length")

    network = graph.to_networkx()
    weak_components = list(nx.weakly_connected_components(network))
    approximate_or_missing = [
        node.id for node in graph.nodes.values()
        if not node.verified
    ]

    return {
        "valid": not errors,
        "errors": errors,
        "connectedComponents": len(weak_components),
        "isolatedNodes": [
            node for node in network.nodes if network.degree(node) == 0
        ],
        "approximateOrMissingNodes": approximate_or_missing,
    }
