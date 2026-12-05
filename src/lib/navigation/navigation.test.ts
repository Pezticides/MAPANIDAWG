/** Exercises the core navigation filters, progress calculations, and lifecycle rules. */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  AccuracyAwareGpsFilter,
  haversineMeters,
  isFreshGpsReading,
  isValidGpsCoordinate,
} from './gpsFilter.ts';
import {
  ArrivalConfirmation,
} from './arrivalDetection.ts';
import {
  matchPositionToSegments,
  nearestPointOnSegment,
  type RouteSegment,
} from './mapMatching.ts';
import {
  calculateNavigationProgress,
  preventProgressRegression,
} from './navigationProgress.ts';
import {
  canReroute,
  OffRouteHysteresis,
  type OffRouteState,
} from './rerouting.ts';
import { NavigationTrackingLifecycle } from './trackingLifecycle.ts';

test('finds nearest point and projection ratio on segment', () => {
  const result = nearestPointOnSegment(
    { latitude: 8.0001, longitude: 124.00005 },
    { latitude: 8.0, longitude: 124.0 },
    { latitude: 8.0, longitude: 124.001 }
  );
  assert.ok(Math.abs(result.ratio - 0.05) < 1e-6);
  assert.ok(result.distanceMeters < 20);
});

test('rejects parallel segment without sufficient confidence', () => {
  const segments: RouteSegment[] = [
    {
      id: 'west',
      start: { latitude: 8.0, longitude: 124.0 },
      end: { latitude: 8.001, longitude: 124.0 },
    },
    {
      id: 'east',
      start: { latitude: 8.0, longitude: 124.01 },
      end: { latitude: 8.001, longitude: 124.01 },
    },
  ];
  const match = matchPositionToSegments(
    { latitude: 8.0005, longitude: 124.005 },
    12,
    segments
  );
  assert.equal(match, null);
});

test('marks close parallel segments as ambiguous', () => {
  const segments: RouteSegment[] = [
    {
      id: 'first-parallel',
      start: { latitude: 8.0, longitude: 124.0 },
      end: { latitude: 8.001, longitude: 124.0 },
    },
    {
      id: 'connector',
      start: { latitude: 8.002, longitude: 124.01 },
      end: { latitude: 8.003, longitude: 124.01 },
    },
    {
      id: 'second-parallel',
      start: { latitude: 8.0, longitude: 124.00005 },
      end: { latitude: 8.001, longitude: 124.00005 },
    },
  ];
  const match = matchPositionToSegments(
    { latitude: 8.0005, longitude: 124.000025 },
    5,
    segments
  );
  if (!match) throw new Error('Expected a candidate segment match.');
  assert.ok(match.confidence < 0.5);
});

test('smooths GPS noise while preserving raw coordinates', () => {
  const filter = new AccuracyAwareGpsFilter();
  const first = filter.filter({
    latitude: 8.4855,
    longitude: 124.656,
    accuracyMeters: 5,
    timestampMs: 1000,
  });
  const noisy = filter.filter({
    latitude: 8.485501,
    longitude: 124.656001,
    accuracyMeters: 5,
    timestampMs: 2500,
  });
  assert.equal(first.accepted, true);
  assert.equal(noisy.accepted, true);
  assert.deepEqual(noisy.raw, {
    latitude: 8.485501,
    longitude: 124.656001,
  });
});

test('rejects poor accuracy and invalid GPS readings', () => {
  const filter = new AccuracyAwareGpsFilter();
  assert.equal(
    filter.filter({
      latitude: 8.4855,
      longitude: 124.656,
      accuracyMeters: 80,
      timestampMs: 1000,
    }).accepted,
    false
  );
  assert.equal(
    isValidGpsCoordinate(91, 124),
    false
  );
});

test('rejects stale duplicate and out-of-order timestamps', () => {
  const filter = new AccuracyAwareGpsFilter();
  const now = 100_000;
  assert.equal(
    filter.filter({
      latitude: 8.4855,
      longitude: 124.656,
      accuracyMeters: 8,
      timestampMs: now,
    }, now).accepted,
    true
  );
  assert.equal(
    filter.filter({
      latitude: 8.4856,
      longitude: 124.656,
      accuracyMeters: 8,
      timestampMs: now,
    }, now).rejectedReason,
    'duplicate-or-out-of-order-timestamp'
  );
  assert.equal(
    filter.filter({
      latitude: 8.4856,
      longitude: 124.656,
      accuracyMeters: 8,
      timestampMs: now - 30_000,
    }, now).rejectedReason,
    'stale-timestamp'
  );
});

test('preserves the last accepted position when a weak reading arrives', () => {
  const filter = new AccuracyAwareGpsFilter();
  const accepted = filter.filter({
    latitude: 8.4855,
    longitude: 124.656,
    accuracyMeters: 8,
    timestampMs: 1000,
  });
  const weak = filter.filter({
    latitude: 8.49,
    longitude: 124.66,
    accuracyMeters: 75,
    timestampMs: 2500,
  });

  assert.equal(weak.accepted, false);
  assert.equal(weak.latitude, accepted.latitude);
  assert.equal(weak.longitude, accepted.longitude);
  assert.deepEqual(weak.raw, {
    latitude: 8.49,
    longitude: 124.66,
  });
});

test('rejects large unexplained GPS jumps', () => {
  const filter = new AccuracyAwareGpsFilter();
  filter.filter({
    latitude: 8.4855,
    longitude: 124.656,
    accuracyMeters: 5,
    timestampMs: 1000,
  });
  const jumped = filter.filter({
    latitude: 8.49,
    longitude: 124.66,
    accuracyMeters: 5,
    timestampMs: 2000,
  });
  assert.equal(jumped.accepted, false);
  assert.equal(jumped.rejectedReason, 'gps-jump');
});

test('calculates segment-based navigation progress', () => {
  const route = [
    { latitude: 8.0, longitude: 124.0 },
    { latitude: 8.0, longitude: 124.001 },
    { latitude: 8.001, longitude: 124.001 },
  ];
  const match = {
    segmentId: 'segment-0',
    segmentIndex: 0,
    matched: { latitude: 8.0, longitude: 124.0005 },
    perpendicularDistanceMeters: 1,
    projectionRatio: 0.5,
    confidence: 0.9,
  };
  const progress = calculateNavigationProgress(
    route,
    match,
    ['segment-0', 'segment-1']
  );
  if (!progress) throw new Error('Expected confident route progress.');
  assert.ok(progress.alreadyTraveledMeters > 0);
  assert.ok(progress.remainingMeters > progress.alreadyTraveledMeters);
  assert.equal(progress.currentSegmentIndex, 0);
  assert.equal(progress.matchedEdgeId, 'segment-0');
  assert.equal(
    calculateNavigationProgress(
      route,
      { ...match, confidence: 0.2 },
      ['segment-0', 'segment-1']
    ),
    null
  );
});

test('navigation progress does not jump backward from GPS noise', () => {
  const progress = {
    alreadyTraveledMeters: 48,
    remainingMeters: 52,
    distanceToNextNodeMeters: 20,
    currentSegmentIndex: 2,
    matchedEdgeId: 'segment-2',
  };
  const smallRegression = preventProgressRegression(progress, 50);
  assert.equal(smallRegression?.alreadyTraveledMeters, 50);
  assert.equal(smallRegression?.remainingMeters, 50);
  assert.equal(preventProgressRegression(progress, 60), null);
});

test('arrival requires consecutive accurate high-confidence readings', () => {
  const arrival = new ArrivalConfirmation(3);
  const update = (distance: number, accuracy = 8, confidence = 0.9) =>
    arrival.update(distance, accuracy, confidence, 10);

  assert.equal(update(6), false);
  assert.equal(update(6), false);
  assert.equal(update(6, 25), false);
  assert.equal(update(6), false);
  assert.equal(update(6), false);
  assert.equal(update(6), true);
});

test('off-route hysteresis prevents one-reading reroutes', () => {
  const hysteresis = new OffRouteHysteresis(3, 2);
  let state: OffRouteState = {
    consecutiveOffRoute: 0,
    consecutiveOnRoute: 0,
    isOffRoute: false,
  };
  state = hysteresis.update(state, true);
  assert.equal(state.isOffRoute, false);
  state = hysteresis.update(state, true);
  assert.equal(state.isOffRoute, false);
  state = hysteresis.update(state, true);
  assert.equal(state.isOffRoute, true);
  state = hysteresis.update(state, false);
  assert.equal(state.isOffRoute, true);
  state = hysteresis.update(state, false);
  assert.equal(state.isOffRoute, false);
});

test('rerouting cooldown rejects repeated requests', () => {
  assert.equal(canReroute(20_000, 10_000, 15_000), false);
  assert.equal(canReroute(25_001, 10_000, 15_000), true);
});

test('validates GPS coordinates and haversine distance', () => {
  assert.equal(isValidGpsCoordinate(8.4855, 124.656), true);
  assert.ok(
    haversineMeters(
      { latitude: 8.0, longitude: 124.0 },
      { latitude: 8.001, longitude: 124.001 }
    ) > 100
  );
});

test('rejects GPS readings outside the freshness window', () => {
  const now = 100_000;
  assert.equal(isFreshGpsReading(now - 15_000, now), true);
  assert.equal(isFreshGpsReading(now - 15_001, now), false);
  assert.equal(isFreshGpsReading(now + 5_000, now), true);
  assert.equal(isFreshGpsReading(now + 5_001, now), false);
  assert.equal(isFreshGpsReading(Number.NaN, now), false);
});

test('tracking lifecycle rejects stale route requests after stop', () => {
  const lifecycle = new NavigationTrackingLifecycle();
  lifecycle.activate();
  const staleRevision = lifecycle.beginRouteRequest();
  const currentRevision = lifecycle.beginRouteRequest();
  assert.equal(lifecycle.isRequestCurrent(staleRevision), false);
  assert.equal(lifecycle.isRequestCurrent(currentRevision), true);
  lifecycle.deactivate();
  assert.equal(lifecycle.isRequestCurrent(currentRevision), false);
  assert.equal(lifecycle.isActive(), false);
});

test('tracking lifecycle keeps one watcher and ignores stale cleanup', () => {
  const lifecycle = new NavigationTrackingLifecycle();
  const firstWatcher = { removed: 0, remove() { this.removed += 1; } };
  const secondWatcher = { removed: 0, remove() { this.removed += 1; } };
  const staleGeneration = lifecycle.activate();
  assert.equal(
    lifecycle.attachSubscription(firstWatcher, staleGeneration),
    true
  );

  const currentGeneration = lifecycle.activate();
  assert.equal(firstWatcher.removed, 1);
  assert.equal(
    lifecycle.attachSubscription(secondWatcher, currentGeneration),
    true
  );
  lifecycle.deactivate(staleGeneration);
  assert.equal(lifecycle.isActive(), true);
  assert.equal(secondWatcher.removed, 0);
  lifecycle.deactivate(currentGeneration);
  assert.equal(secondWatcher.removed, 1);
  assert.equal(lifecycle.isActive(), false);
});
