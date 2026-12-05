"""Estimate preliminary graph coordinate corrections from calibration points."""
from __future__ import annotations

import argparse
import json
import math
from pathlib import Path

import networkx as nx
import numpy as np


EARTH_RADIUS_METERS = 6_371_008.8


class CalibrationError(ValueError):
    pass


def is_valid_geographic_coordinate(latitude: object, longitude: object) -> bool:
    return (
        isinstance(latitude, (int, float))
        and isinstance(longitude, (int, float))
        and math.isfinite(float(latitude))
        and math.isfinite(float(longitude))
        and -90 <= float(latitude) <= 90
        and -180 <= float(longitude) <= 180
    )


def is_collinear(points: list[tuple[float, float]], tolerance: float = 1e-9) -> bool:
    if len(points) < 3:
        return True
    x1, y1 = points[0]
    x2, y2 = points[1]
    for x3, y3 in points[2:]:
        cross = (x2 - x1) * (y3 - y1) - (y2 - y1) * (x3 - x1)
        scale = (
            math.hypot(x2 - x1, y2 - y1)
            * math.hypot(x3 - x1, y3 - y1)
        )
        if scale == 0 or abs(cross) / scale > tolerance:
            return False
    return True


def fit_affine(
    control_points: list[dict],
) -> tuple[np.ndarray, np.ndarray]:
    if len(control_points) < 3:
        raise CalibrationError(
            "At least three geographic control points are required."
        )

    pixels = [
        (float(point["pixel"]["x"]), float(point["pixel"]["y"]))
        for point in control_points
    ]
    if is_collinear(pixels):
        raise CalibrationError(
            "Control points are collinear; an affine pixel transform is not identifiable."
        )

    design = np.array(
        [[x, y, 1.0] for x, y in pixels],
        dtype=float,
    )
    latitudes = np.array(
        [float(point["geographic"]["latitude"]) for point in control_points],
        dtype=float,
    )
    longitudes = np.array(
        [float(point["geographic"]["longitude"]) for point in control_points],
        dtype=float,
    )

    try:
        latitude_coefficients = np.linalg.lstsq(design, latitudes, rcond=None)[0]
        longitude_coefficients = np.linalg.lstsq(design, longitudes, rcond=None)[0]
    except np.linalg.LinAlgError as error:
        raise CalibrationError("Affine calibration solve failed.") from error

    if not np.all(np.isfinite(latitude_coefficients)):
        raise CalibrationError("Latitude coefficients are invalid.")
    if not np.all(np.isfinite(longitude_coefficients)):
        raise CalibrationError("Longitude coefficients are invalid.")

    return latitude_coefficients, longitude_coefficients


def pixel_to_geographic(
    x: float,
    y: float,
    latitude_coefficients: np.ndarray,
    longitude_coefficients: np.ndarray,
) -> tuple[float, float]:
    vector = np.array([x, y, 1.0], dtype=float)
    latitude = float(vector @ latitude_coefficients)
    longitude = float(vector @ longitude_coefficients)
    if not is_valid_geographic_coordinate(latitude, longitude):
        raise CalibrationError(
            f"Converted coordinate is invalid: {latitude}, {longitude}"
        )
    return latitude, longitude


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


def validate_control_points(control_points: list[dict]) -> list[dict]:
    validated: list[dict] = []
    for point in control_points:
        if not isinstance(point, dict):
            raise CalibrationError("Each control point must be an object.")
        pixel = point.get("pixel")
        geographic = point.get("geographic")
        if not isinstance(pixel, dict) or not isinstance(geographic, dict):
            raise CalibrationError("Control points require pixel and geographic objects.")

        x = pixel.get("x")
        y = pixel.get("y")
        latitude = geographic.get("latitude")
        longitude = geographic.get("longitude")
        if (
            not isinstance(x, (int, float))
            or not isinstance(y, (int, float))
            or not math.isfinite(float(x))
            or not math.isfinite(float(y))
            or x < 0
            or y < 0
        ):
            raise CalibrationError(
                f"Invalid pixel coordinate in control point {point.get('landmarkId')}"
            )
        if not is_valid_geographic_coordinate(latitude, longitude):
            raise CalibrationError(
                f"Invalid geographic coordinate in control point {point.get('landmarkId')}"
            )

        validated.append(
            {
                **point,
                "pixel": {"x": float(x), "y": float(y)},
                "geographic": {
                    "latitude": float(latitude),
                    "longitude": float(longitude),
                },
            }
        )
    return validated


def calculate_residuals(
    control_points: list[dict],
    latitude_coefficients: np.ndarray,
    longitude_coefficients: np.ndarray,
) -> list[dict]:
    residuals: list[dict] = []
    for point in control_points:
        latitude, longitude = pixel_to_geographic(
            point["pixel"]["x"],
            point["pixel"]["y"],
            latitude_coefficients,
            longitude_coefficients,
        )
        expected = point["geographic"]
        distance = haversine_meters(
            latitude,
            longitude,
            expected["latitude"],
            expected["longitude"],
        )
        residuals.append(
            {
                "landmarkId": point["landmarkId"],
                "converted": {
                    "latitude": round(latitude, 10),
                    "longitude": round(longitude, 10),
                },
                "expected": expected,
                "errorMeters": round(distance, 3),
            }
        )
    return residuals


def calibrate(
    control_points: list[dict],
    *,
    maximum_average_error_meters: float = 50.0,
    maximum_control_point_error_meters: float = 100.0,
) -> dict:
    validated = validate_control_points(control_points)
    latitude_coefficients, longitude_coefficients = fit_affine(validated)
    residuals = calculate_residuals(
        validated,
        latitude_coefficients,
        longitude_coefficients,
    )
    errors = [item["errorMeters"] for item in residuals]
    average_error = sum(errors) / len(errors)
    maximum_error = max(errors)

    passed = (
        average_error <= maximum_average_error_meters
        and maximum_error <= maximum_control_point_error_meters
    )
    return {
        "status": "calibrated" if passed else "not-calibrated",
        "passedResidualThreshold": passed,
        "confidence": "low" if not passed else "medium",
        "controlPointCount": len(validated),
        "averageErrorMeters": round(average_error, 3),
        "maximumErrorMeters": round(maximum_error, 3),
        "maximumAllowedAverageErrorMeters": maximum_average_error_meters,
        "maximumAllowedControlPointErrorMeters": maximum_control_point_error_meters,
        "controlPoints": validated,
        "residuals": residuals,
        "latitudeCoefficients": [round(float(value), 12) for value in latitude_coefficients],
        "longitudeCoefficients": [round(float(value), 12) for value in longitude_coefficients],
        "uncertainty": (
            "Existing campus coordinates are approximate references, not surveyed "
            "building entrances. Converted coordinates require field verification."
        ),
    }


def graph_components(graph: dict) -> list[list[str]]:
    network = nx.Graph()
    node_ids = [
        node["id"]
        for node in graph.get("nodes", [])
        if isinstance(node, dict) and isinstance(node.get("id"), str)
    ]
    network.add_nodes_from(node_ids)
    for edge in graph.get("edges", []):
        if not isinstance(edge, dict):
            continue
        start = edge.get("startNodeId")
        end = edge.get("endNodeId")
        if start in node_ids and end in node_ids:
            network.add_edge(start, end)
    return [sorted(component) for component in nx.connected_components(network)]


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--control-points",
        default="calibration_control_points.json",
    )
    parser.add_argument(
        "--graph",
        default="../mapa/src/data/navigation/campusGraph.json",
    )
    parser.add_argument(
        "--report",
        default="calibration_report.json",
    )
    args = parser.parse_args()

    root = Path(__file__).resolve().parent
    controls_path = (root / args.control_points).resolve()
    graph_path = (root / args.graph).resolve()
    report_path = (root / args.report).resolve()

    control_data = json.loads(controls_path.read_text(encoding="utf-8"))
    control_points = validate_control_points(control_data["controlPoints"])
    graph = json.loads(graph_path.read_text(encoding="utf-8"))
    calibration = calibrate(control_points)
    components = graph_components(graph)

    result = {
        "schemaVersion": 1,
        "image": "ustp-standard-map.png",
        "calibration": calibration,
        "components": {
            "count": len(components),
            "components": components,
        },
        "suspectedMissingConnections": [],
    }

    report_path.write_text(
        json.dumps(result, indent=2) + "\n",
        encoding="utf-8",
    )

    graph["calibration"] = {
        "status": calibration["status"],
        "confidence": calibration["confidence"],
        "referencePoints": [
            point["geographic"] for point in control_points
        ],
        "controlPoints": control_points,
        "averageErrorMeters": calibration["averageErrorMeters"],
        "maximumErrorMeters": calibration["maximumErrorMeters"],
        "passedResidualThreshold": calibration["passedResidualThreshold"],
        "note": (
            "No building entrance is approved. Existing campus coordinates are "
            "approximate landmarks only."
        ),
    }
    for node in graph["nodes"]:
        node.pop("coordinate", None)
    if calibration["passedResidualThreshold"]:
        latitude_coefficients = np.array(calibration["latitudeCoefficients"])
        longitude_coefficients = np.array(calibration["longitudeCoefficients"])
        converted_count = 0
        for node in graph["nodes"]:
            local = node.get("localCoordinate")
            if not isinstance(local, dict):
                continue
            latitude, longitude = pixel_to_geographic(
                local["x"],
                local["y"],
                latitude_coefficients,
                longitude_coefficients,
            )
            node["coordinate"] = {
                "latitude": round(latitude, 10),
                "longitude": round(longitude, 10),
                "source": "affine-pixel-estimate",
                "confidence": "low",
            }
            converted_count += 1
        result["convertedNodeCount"] = converted_count
    else:
        result["convertedNodeCount"] = 0

    graph_path.write_text(
        json.dumps(graph, indent=2) + "\n",
        encoding="utf-8",
    )
    report_path.write_text(
        json.dumps(result, indent=2) + "\n",
        encoding="utf-8",
    )

    print(
        json.dumps(
            {
                "calibrationStatus": calibration["status"],
                "controlPointCount": calibration["controlPointCount"],
                "averageErrorMeters": calibration["averageErrorMeters"],
                "maximumErrorMeters": calibration["maximumErrorMeters"],
                "componentCount": len(components),
                "convertedNodeCount": result["convertedNodeCount"],
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
