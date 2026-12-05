"""Test calibration calculations and their handling of invalid control points."""
import math

import numpy as np
import pytest

from calibrate_preliminary_graph import (
    CalibrationError,
    calibrate,
    fit_affine,
    graph_components,
    is_collinear,
    is_valid_geographic_coordinate,
    pixel_to_geographic,
)


CONTROL_POINTS = [
    {
        "landmarkId": "a",
        "pixel": {"x": 0, "y": 0},
        "geographic": {"latitude": 8.0, "longitude": 124.0},
    },
    {
        "landmarkId": "b",
        "pixel": {"x": 100, "y": 0},
        "geographic": {"latitude": 8.01, "longitude": 124.01},
    },
    {
        "landmarkId": "c",
        "pixel": {"x": 0, "y": 100},
        "geographic": {"latitude": 7.99, "longitude": 124.02},
    },
]


def test_affine_transform_matches_control_points():
    latitude, longitude = fit_affine(CONTROL_POINTS)
    lat, lon = pixel_to_geographic(
        50,
        50,
        latitude,
        longitude,
    )
    assert math.isclose(lat, 8.0, abs_tol=1e-9)
    assert math.isclose(lon, 124.015, abs_tol=1e-9)


def test_coordinate_conversion_is_in_geographic_range():
    latitude, longitude = fit_affine(CONTROL_POINTS)
    lat, lon = pixel_to_geographic(
        25,
        25,
        latitude,
        longitude,
    )
    assert is_valid_geographic_coordinate(lat, lon)


def test_insufficient_control_points_are_rejected():
    with pytest.raises(CalibrationError, match="At least three"):
        fit_affine(CONTROL_POINTS[:2])


def test_collinear_control_points_are_rejected():
    collinear = [
        {
            "landmarkId": "a",
            "pixel": {"x": 0, "y": 0},
            "geographic": {"latitude": 8.0, "longitude": 124.0},
        },
        {
            "landmarkId": "b",
            "pixel": {"x": 10, "y": 10},
            "geographic": {"latitude": 8.001, "longitude": 124.001},
        },
        {
            "landmarkId": "c",
            "pixel": {"x": 20, "y": 20},
            "geographic": {"latitude": 8.002, "longitude": 124.002},
        },
    ]
    assert is_collinear([(p["pixel"]["x"], p["pixel"]["y"]) for p in collinear])
    with pytest.raises(CalibrationError, match="collinear"):
        fit_affine(collinear)


def test_residual_threshold_controls_calibration_status():
    exact_points = CONTROL_POINTS + [
        {
            "landmarkId": "d",
            "pixel": {"x": 100, "y": 100},
            "geographic": {"latitude": 8.0, "longitude": 124.03},
        },
    ]
    exact = calibrate(
        exact_points,
        maximum_average_error_meters=0.001,
        maximum_control_point_error_meters=0.001,
    )
    assert exact["status"] == "calibrated"
    assert exact["passedResidualThreshold"]

    poor_points = exact_points + [
        {
            "landmarkId": "e",
            "pixel": {"x": 200, "y": 150},
            "geographic": {
                "latitude": 8.2,
                "longitude": 124.2,
            },
        },
    ]
    poor = calibrate(
        poor_points,
        maximum_average_error_meters=0.000001,
        maximum_control_point_error_meters=0.000001,
    )
    assert poor["status"] == "not-calibrated"
    assert not poor["passedResidualThreshold"]


def test_invalid_geographic_coordinates_are_rejected():
    assert not is_valid_geographic_coordinate(91, 124)
    assert not is_valid_geographic_coordinate(8, 181)
    assert not is_valid_geographic_coordinate(float("nan"), 124)

    latitude_coefficients = np.array([0.0, 0.0, 8.0])
    longitude_coefficients = np.array([0.0, 0.0, 200.0])
    with pytest.raises(CalibrationError, match="invalid"):
        pixel_to_geographic(
            1,
            1,
            latitude_coefficients,
            longitude_coefficients,
        )


def test_disconnected_components_are_reported():
    graph = {
        "nodes": [{"id": "a"}, {"id": "b"}, {"id": "c"}],
        "edges": [{"startNodeId": "a", "endNodeId": "b"}],
    }
    components = graph_components(graph)
    assert components == [["a", "b"], ["c"]]
