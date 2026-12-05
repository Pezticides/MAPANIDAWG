/** Matches noisy GPS positions to plausible segments on the active walking route. */
import { haversineMeters, type GpsCoordinate } from './gpsFilter.ts';

export type RouteSegment = {
  id: string;
  start: GpsCoordinate;
  end: GpsCoordinate;
};

export type SegmentMatch = {
  segmentId: string;
  segmentIndex: number;
  matched: GpsCoordinate;
  perpendicularDistanceMeters: number;
  projectionRatio: number;
  confidence: number;
};

export function createRouteSegments(
  coordinates: GpsCoordinate[]
): RouteSegment[] {
  return coordinates.slice(0, -1).map((start, segmentIndex) => ({
    id: `route-segment-${segmentIndex}`,
    start,
    end: coordinates[segmentIndex + 1],
  }));
}

export function nearestPointOnSegment(
  position: GpsCoordinate,
  start: GpsCoordinate,
  end: GpsCoordinate
): GpsCoordinate & { ratio: number; distanceMeters: number } {
  const toRadians = (value: number) => (value * Math.PI) / 180;
  const latitudeScale = Math.cos(toRadians(position.latitude));
  const dx = (end.longitude - start.longitude) * latitudeScale * 111_320;
  const dy = (end.latitude - start.latitude) * 110_540;
  const px =
    (position.longitude - start.longitude) * latitudeScale * 111_320;
  const py = (position.latitude - start.latitude) * 110_540;
  const lengthSquared = dx * dx + dy * dy;

  if (lengthSquared === 0) {
    return {
      ...start,
      ratio: 0,
      distanceMeters: haversineMeters(position, start),
    };
  }

  const ratio = Math.max(0, Math.min(1, (px * dx + py * dy) / lengthSquared));
  const matched = {
    latitude: start.latitude + (end.latitude - start.latitude) * ratio,
    longitude: start.longitude + (end.longitude - start.longitude) * ratio,
  };

  return {
    ...matched,
    ratio,
    distanceMeters: haversineMeters(position, matched),
  };
}

export function matchPositionToSegments(
  position: GpsCoordinate,
  accuracyMeters: number,
  segments: RouteSegment[],
  previousSegmentIndex = -1
): SegmentMatch | null {
  if (segments.length === 0) return null;

  let best: {
    segment: RouteSegment;
    segmentIndex: number;
    projected: ReturnType<typeof nearestPointOnSegment>;
    continuityBonus: number;
  } | null = null;
  const candidates: {
    segmentIndex: number;
    distanceMeters: number;
    projected: GpsCoordinate;
  }[] = [];

  for (let segmentIndex = 0; segmentIndex < segments.length; segmentIndex++) {
    const segment = segments[segmentIndex];
    const projected = nearestPointOnSegment(
      position,
      segment.start,
      segment.end
    );
    const continuityBonus =
      segmentIndex === previousSegmentIndex
        ? 8
        : Math.abs(segmentIndex - previousSegmentIndex) === 1
          ? 3
          : 0;
    const candidate = {
      segment,
      segmentIndex,
      projected,
      continuityBonus,
    };
    candidates.push({
      segmentIndex,
      distanceMeters: projected.distanceMeters,
      projected,
    });
    if (
      !best ||
      projected.distanceMeters - continuityBonus <
        best.projected.distanceMeters - best.continuityBonus
    ) {
      best = candidate;
    }
  }

  if (!best) return null;
  const allowedDistance =
    Math.max(25, accuracyMeters * 1.5);
  if (best.projected.distanceMeters > allowedDistance) {
    return null;
  }

  const confidenceDistance =
    Math.max(1, allowedDistance - best.projected.distanceMeters);
  let confidence = Math.max(
    0,
    Math.min(
      1,
      confidenceDistance / allowedDistance +
        (best.continuityBonus > 0 ? 0.15 : 0)
    )
  );
  const ambiguityThreshold = Math.max(8, accuracyMeters * 0.75);
  const nonAdjacentDistances = candidates
    .filter(
      candidate =>
        Math.abs(candidate.segmentIndex - best.segmentIndex) > 1 &&
        haversineMeters(candidate.projected, best.projected) <=
          ambiguityThreshold
    )
    .map(candidate => candidate.distanceMeters);
  const closestNonAdjacentDistance = Math.min(
    ...nonAdjacentDistances,
    Infinity
  );
  if (Number.isFinite(closestNonAdjacentDistance)) {
    const separation =
      closestNonAdjacentDistance - best.projected.distanceMeters;
    confidence *= Math.max(
      0,
      Math.min(1, separation / ambiguityThreshold)
    );
  }

  return {
    segmentId: best.segment.id,
    segmentIndex: best.segmentIndex,
    matched: {
      latitude: best.projected.latitude,
      longitude: best.projected.longitude,
    },
    perpendicularDistanceMeters: best.projected.distanceMeters,
    projectionRatio: best.projected.ratio,
    confidence,
  };
}
