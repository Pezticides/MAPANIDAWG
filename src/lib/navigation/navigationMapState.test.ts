/** Verifies map-session state transitions without mounting the screen. */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  NavigationMapState,
  shouldKeepNavigationPresentation,
} from './navigationMapState.ts';
import { RouteRequestRevision } from './routeRequestRevision.ts';

const originalRoute = [
  { latitude: 8, longitude: 124 },
  { latitude: 8, longitude: 124.001 },
  { latitude: 8.001, longitude: 124.001 },
];
const replacementRoute = [
  { latitude: 8.1, longitude: 124.1 },
  { latitude: 8.1, longitude: 124.101 },
  { latitude: 8.101, longitude: 124.101 },
];

test('keeps one route layer per traveled and remaining portion', () => {
  const mapState = new NavigationMapState();
  const route = mapState.setRoute(originalRoute, 'building-1');
  assert.equal(route.traveledCoordinates.length, 0);
  assert.deepEqual(route.remainingCoordinates, originalRoute);

  mapState.startNavigation(1);
  const progress = mapState.updateProgress(
    1,
    route.revision,
    0,
    { latitude: 8, longitude: 124.0005 },
    50
  );
  assert.ok(progress);
  assert.deepEqual(progress.traveledCoordinates, [
    originalRoute[0],
    { latitude: 8, longitude: 124.0005 },
  ]);
  assert.deepEqual(progress.remainingCoordinates, [
    { latitude: 8, longitude: 124.0005 },
    originalRoute[1],
    originalRoute[2],
  ]);
});

test('rerouting replaces the old route and rejects stale progress', () => {
  const mapState = new NavigationMapState();
  const oldRoute = mapState.setRoute(originalRoute, 'building-1');
  mapState.startNavigation(5);

  const newRoute = mapState.setRoute(replacementRoute, 'building-1');
  assert.ok(newRoute.revision > oldRoute.revision);
  assert.equal(
    mapState.updateProgress(
      5,
      oldRoute.revision,
      0,
      originalRoute[1],
      50
    ),
    null
  );
  assert.deepEqual(
    mapState.getRouteLayers().remainingCoordinates,
    replacementRoute
  );
  assert.equal(mapState.getDestinationId(), 'building-1');
});

test('rerouting preserves the latest user marker position', () => {
  const mapState = new NavigationMapState();
  mapState.setRoute(originalRoute, 'building-1');
  mapState.startNavigation(6);
  const location = {
    latitude: 8.0001,
    longitude: 124.0001,
    accuracyMeters: 4,
    timestampMs: 2000,
  };
  assert.equal(mapState.updateUserLocation(6, location), true);

  mapState.setRoute(replacementRoute, 'building-1');
  assert.deepEqual(mapState.getUserLocationReading(), location);
});

test('map touch, marker, drag, and zoom preserve the active navigation card', () => {
  const mapState = new NavigationMapState();
  mapState.setRoute(originalRoute, 'building-1');
  mapState.startNavigation(12);

  for (const interaction of ['mapPress', 'marker', 'drag', 'zoom'] as const) {
    assert.equal(mapState.handleMapInteraction(interaction), true);
    assert.equal(mapState.isNavigationActive(), true);
    assert.equal(mapState.getDestinationId(), 'building-1');
    assert.equal(
      shouldKeepNavigationPresentation(
        mapState.isNavigationActive(),
        false,
        mapState.getDestinationId() !== null
      ),
      true
    );
  }
  assert.equal(mapState.isFollowingUser(), false);
  assert.deepEqual(mapState.recenterOnUser(), null);
});

test('camera gestures only disable follow and recenter restores it', () => {
  const mapState = new NavigationMapState();
  mapState.setRoute(originalRoute, 'building-1');
  mapState.startNavigation(13);
  mapState.updateUserLocation(13, {
    latitude: 8,
    longitude: 124,
    accuracyMeters: 4,
    timestampMs: 2000,
  });

  assert.equal(mapState.handleMapInteraction('drag'), true);
  assert.equal(mapState.isNavigationActive(), true);
  assert.equal(mapState.isFollowingUser(), false);
  assert.deepEqual(mapState.recenterOnUser(), {
    latitude: 8,
    longitude: 124,
  });
  assert.equal(mapState.isFollowingUser(), true);
});

test('temporary invalid GPS fixes do not end navigation or hide its card', () => {
  const mapState = new NavigationMapState();
  mapState.setRoute(originalRoute, 'building-1');
  mapState.startNavigation(14);

  assert.equal(
    mapState.updateUserLocation(14, {
      latitude: 91,
      longitude: 124,
      accuracyMeters: 5,
      timestampMs: 3000,
    }),
    false
  );
  assert.equal(mapState.isNavigationActive(), true);
  assert.equal(
    shouldKeepNavigationPresentation(
      mapState.isNavigationActive(),
      false,
      mapState.getDestinationId() !== null
    ),
    true
  );
});

test('GPS progress updates retain the destination and navigation presentation', () => {
  const mapState = new NavigationMapState();
  const route = mapState.setRoute(originalRoute, 'building-1');
  mapState.startNavigation(17);
  const reading = {
    latitude: 8.0001,
    longitude: 124.0001,
    accuracyMeters: 4,
    timestampMs: 4000,
  };
  assert.equal(mapState.updateUserLocation(17, reading), true);

  mapState.updateProgress(
    17,
    route.revision,
    0,
    { latitude: 8, longitude: 124.0005 },
    50
  );
  assert.equal(mapState.getDestinationId(), 'building-1');
  assert.equal(
    shouldKeepNavigationPresentation(
      mapState.isNavigationActive(),
      false,
      mapState.getDestinationId() !== null
    ),
    true
  );
});

test('arrival keeps the navigation card until the arrival state is dismissed', () => {
  const mapState = new NavigationMapState();
  mapState.setRoute(originalRoute, 'building-1');
  mapState.startNavigation(15);
  mapState.stopNavigation(15);

  assert.equal(
    shouldKeepNavigationPresentation(
      false,
      true,
      mapState.getDestinationId() !== null
    ),
    true
  );
  assert.equal(
    shouldKeepNavigationPresentation(false, false, false),
    false
  );
});

test('explicit cancellation clears route overlays and navigation presentation', () => {
  const mapState = new NavigationMapState();
  mapState.setRoute(originalRoute, 'building-1');
  mapState.startNavigation(16);
  mapState.stopNavigation(16);
  const cleared = mapState.setRoute([], null);

  assert.equal(mapState.isNavigationActive(), false);
  assert.equal(
    shouldKeepNavigationPresentation(false, false, false),
    false
  );
  assert.deepEqual(cleared.remainingCoordinates, []);
  assert.deepEqual(cleared.traveledCoordinates, []);
});

test('a late route response cannot replace a newer route request', () => {
  const requests = new RouteRequestRevision();
  const oldRequest = requests.begin();
  const currentRequest = requests.begin();
  assert.equal(requests.isCurrent(oldRequest), false);
  assert.equal(requests.isCurrent(currentRequest), true);

  requests.invalidate();
  assert.equal(requests.isCurrent(currentRequest), false);
});

test('accepts filtered GPS positions only for the active session', () => {
  const mapState = new NavigationMapState();
  mapState.setRoute(originalRoute, 'building-1');
  mapState.startNavigation(10);

  const position = { latitude: 8.0001, longitude: 124.0001 };
  const reading = {
    ...position,
    accuracyMeters: 5,
    timestampMs: 1000,
  };
  assert.equal(mapState.updateUserLocation(10, reading), true);
  assert.deepEqual(mapState.getUserLocation(), position);
  assert.deepEqual(mapState.getUserLocationReading(), reading);
  assert.equal(
    mapState.updateUserLocation(9, {
      latitude: 9,
      longitude: 124,
      accuracyMeters: 5,
      timestampMs: 2000,
    }),
    false
  );

  mapState.stopNavigation(10);
  assert.equal(
    mapState.updateUserLocation(10, {
      latitude: 8.0002,
      longitude: 124.0002,
      accuracyMeters: 5,
      timestampMs: 3000,
    }),
    false
  );
  assert.deepEqual(mapState.getUserLocation(), position);
});

test('keeps route progress monotonic and synchronized with the line split', () => {
  const mapState = new NavigationMapState();
  const route = mapState.setRoute(originalRoute, 'building-1');
  mapState.startNavigation(3);

  const accepted = mapState.updateProgress(
    3,
    route.revision,
    1,
    { latitude: 8.0005, longitude: 124.001 },
    100
  );
  assert.ok(accepted);
  assert.equal(accepted.traveledCoordinates.at(-1)?.latitude, 8.0005);

  assert.equal(
    mapState.updateProgress(
      3,
      route.revision,
      0,
      { latitude: 8, longitude: 124.0005 },
      90
    ),
    null
  );
  assert.deepEqual(mapState.getRouteLayers(), accepted);
});

test('stopping navigation restores the preview route and normal camera behavior', () => {
  const mapState = new NavigationMapState();
  const route = mapState.setRoute(originalRoute, 'building-1');
  mapState.startNavigation(7);
  mapState.updateUserLocation(7, {
    latitude: 8,
    longitude: 124,
    accuracyMeters: 5,
    timestampMs: 1000,
  });
  mapState.updateProgress(
    7,
    route.revision,
    0,
    { latitude: 8, longitude: 124.0005 },
    50
  );

  mapState.noteManualCameraMovement();
  assert.equal(mapState.isFollowingUser(), false);
  assert.deepEqual(mapState.recenterOnUser(), {
    latitude: 8,
    longitude: 124,
  });
  assert.equal(mapState.isFollowingUser(), true);

  const restored = mapState.stopNavigation(7);
  assert.ok(restored);
  assert.equal(mapState.isNavigationActive(), false);
  assert.equal(mapState.isFollowingUser(), false);
  assert.deepEqual(restored.traveledCoordinates, []);
  assert.deepEqual(restored.remainingCoordinates, originalRoute);
  assert.equal(restored.destinationId, 'building-1');
});
