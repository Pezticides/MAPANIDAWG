/** Calculates route progress and remaining distance from matched GPS positions. */
import { haversineMeters, type GpsCoordinate } from './gpsFilter.ts';
import type { SegmentMatch } from './mapMatching.ts';

export type RoutePoint = GpsCoordinate;

export type NavigationProgress = {
  alreadyTraveledMeters: number;
  remainingMeters: number;
  distanceToNextNodeMeters: number;
  currentSegmentIndex: number;
  matchedEdgeId: string;
};

export function calculateNavigationProgress(
  routeCoordinates: RoutePoint[],
  match: SegmentMatch,
  matchedEdgeIds: string[]
): NavigationProgress | null {
  if (match.confidence < 0.5) return null;

  if (routeCoordinates.length < 2) {
    return {
      alreadyTraveledMeters: 0,
      remainingMeters: 0,
      distanceToNextNodeMeters: 0,
      currentSegmentIndex: 0,
      matchedEdgeId: matchedEdgeIds[0] ?? '',
    };
  }

  if (
    match.segmentIndex < 0 ||
    match.segmentIndex >= routeCoordinates.length - 1
  ) {
    return null;
  }

  let alreadyTraveled = 0;
  for (let index = 0; index < match.segmentIndex; index++) {
    alreadyTraveled += haversineMeters(
      routeCoordinates[index],
      routeCoordinates[index + 1]
    );
  }

  const segmentStart = routeCoordinates[match.segmentIndex];
  const segmentEnd = routeCoordinates[match.segmentIndex + 1];
  alreadyTraveled += haversineMeters(segmentStart, match.matched);

  let remaining = haversineMeters(match.matched, segmentEnd);
  for (
    let index = match.segmentIndex + 1;
    index < routeCoordinates.length - 1;
    index++
  ) {
    remaining += haversineMeters(
      routeCoordinates[index],
      routeCoordinates[index + 1]
    );
  }

  return {
    alreadyTraveledMeters: alreadyTraveled,
    remainingMeters: remaining,
    distanceToNextNodeMeters: haversineMeters(
      match.matched,
      segmentEnd
    ),
    currentSegmentIndex: match.segmentIndex,
    matchedEdgeId:
      matchedEdgeIds[match.segmentIndex] ?? match.segmentId,
  };
}

export function preventProgressRegression(
  progress: NavigationProgress,
  previousTraveledMeters: number,
  regressionToleranceMeters = 5
): NavigationProgress | null {
  const regression =
    previousTraveledMeters - progress.alreadyTraveledMeters;
  if (regression > regressionToleranceMeters) return null;
  if (regression <= 0) return progress;

  const routeDistance =
    progress.alreadyTraveledMeters + progress.remainingMeters;
  return {
    ...progress,
    alreadyTraveledMeters: previousTraveledMeters,
    remainingMeters: Math.max(0, routeDistance - previousTraveledMeters),
  };
}
