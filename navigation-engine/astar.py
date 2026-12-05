"""Find shortest weighted routes through the campus graph with A* search."""
from __future__ import annotations

import heapq

from graph_model import CampusGraph, haversine_meters


class RouteNotFoundError(Exception):
    pass


def find_astar_route(
    graph: CampusGraph,
    origin_id: str,
    destination_id: str,
    *,
    accessible_only: bool = False,
    avoid_restricted: bool = True,
) -> dict:
    if origin_id not in graph.nodes:
        raise RouteNotFoundError(f"Unknown origin node: {origin_id}")
    if destination_id not in graph.nodes:
        raise RouteNotFoundError(f"Unknown destination node: {destination_id}")

    network = graph.to_networkx(
        accessible_only=accessible_only,
        avoid_restricted=avoid_restricted,
    )
    if origin_id not in network or destination_id not in network:
        raise RouteNotFoundError("Origin or destination is excluded by route restrictions")
    if origin_id == destination_id:
        node = graph.nodes[origin_id]
        return {
            "nodeIds": [origin_id],
            "coordinates": [[node.latitude, node.longitude]],
            "distanceMeters": 0.0,
        }

    destination = graph.nodes[destination_id]

    def heuristic(node_id: str) -> float:
        node = graph.nodes[node_id]
        return haversine_meters(
            node.latitude,
            node.longitude,
            destination.latitude,
            destination.longitude,
        )

    queue: list[tuple[float, float, str]] = [(heuristic(origin_id), 0.0, origin_id)]
    best_distance = {origin_id: 0.0}
    previous: dict[str, str] = {}

    while queue:
        _, current_distance, current_id = heapq.heappop(queue)
        if current_distance != best_distance.get(current_id):
            continue
        if current_id == destination_id:
            break

        for _, neighbor_id, attributes in network.out_edges(current_id, data=True):
            candidate = current_distance + float(attributes["length"])
            if candidate >= best_distance.get(neighbor_id, float("inf")):
                continue
            best_distance[neighbor_id] = candidate
            previous[neighbor_id] = current_id
            heapq.heappush(
                queue,
                (
                    candidate + heuristic(neighbor_id),
                    candidate,
                    neighbor_id,
                ),
            )

    if destination_id not in best_distance:
        raise RouteNotFoundError(
            f"No walking route connects {origin_id} to {destination_id}"
        )

    node_ids: list[str] = []
    cursor = destination_id
    while True:
        node_ids.append(cursor)
        if cursor == origin_id:
            break
        cursor = previous[cursor]
    node_ids.reverse()

    coordinates = [
        [graph.nodes[node_id].latitude, graph.nodes[node_id].longitude]
        for node_id in node_ids
    ]

    return {
        "nodeIds": node_ids,
        "coordinates": coordinates,
        "distanceMeters": round(best_distance[destination_id], 3),
    }
