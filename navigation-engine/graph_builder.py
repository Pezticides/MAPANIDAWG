"""Build a preliminary campus navigation graph from source location data."""
from __future__ import annotations

import argparse
import json
import re
from pathlib import Path

from graph_model import CampusGraph, Node


def parse_campus_locations(path: Path) -> list[dict]:
    source = path.read_text(encoding="utf-8")
    objects = re.findall(r"\{([^{}]*?isApproximate:\s*(true|false)[^{}]*?)\}", source, re.DOTALL)
    locations: list[dict] = []

    for block, _ in objects:
        def value(field: str) -> str | None:
            match = re.search(rf"\b{field}:\s*(['\"])(.*?)\1", block)
            return match.group(2) if match else None

        location_id = value("id")
        name = value("name")
        latitude_match = re.search(r"\blatitude:\s*(-?\d+(?:\.\d+)?)", block)
        longitude_match = re.search(r"\blongitude:\s*(-?\d+(?:\.\d+)?)", block)
        if not location_id or not name or not latitude_match or not longitude_match:
            continue

        locations.append(
            {
                "id": location_id,
                "name": name,
                "latitude": float(latitude_match.group(1)),
                "longitude": float(longitude_match.group(1)),
                "isApproximate": "true" in block,
            }
        )
    return locations


def build_campus_graph(source_path: Path) -> CampusGraph:
    graph = CampusGraph(graph_status="unverified")
    for location in parse_campus_locations(source_path):
        graph.add_node(
            Node(
                id=f"building:{location['id']}",
                latitude=location["latitude"],
                longitude=location["longitude"],
                node_type="building_entrance",
                associated_building_id=location["id"],
                verified=not location["isApproximate"],
            )
        )
    return graph


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--source",
        default="../mapa/data/campusLocations.ts",
    )
    parser.add_argument(
        "--output",
        default="../mapa/assets/navigation/campus_graph.json",
    )
    args = parser.parse_args()

    root = Path(__file__).resolve().parent
    source = (root / args.source).resolve()
    output = (root / args.output).resolve()
    graph = build_campus_graph(source)

    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(
        json.dumps(graph.to_dict(), indent=2) + "\n",
        encoding="utf-8",
    )

    print(
        f"Exported {len(graph.nodes)} building nodes and "
        f"{len(graph.edges)} verified walkway edges"
    )
    print(
        "No walkway edges are exported until actual USTP walkways are surveyed "
        "and validated."
    )


if __name__ == "__main__":
    main()
