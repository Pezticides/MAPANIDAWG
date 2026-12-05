/** Verifies the WebView marker controller's movement, heading, and follow behavior. */
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import test from 'node:test';

import { AccuracyAwareGpsFilter } from './gpsFilter.ts';
import {
  NavigationMapState,
  shouldKeepNavigationPresentation,
} from './navigationMapState.ts';
import { USER_LOCATION_MARKER_SCRIPT } from './userLocationMarkerScript.ts';

function createHarness() {
  let activeSession: number | null = 7;
  let followUser = true;
  let locationVisible = true;
  let epochNow = Date.now();
  let frameNow = 0;
  let nextFrameId = 0;
  let markerCreations = 0;
  let markerIconHtml = '';
  const frames = new Map<number, (timestamp: number) => void>();
  const layers = new Set<object>();
  const panCalls: unknown[] = [];
  const map = {
    addLayer(layer: object) {
      layers.add(layer);
    },
    removeLayer(layer: object) {
      layers.delete(layer);
    },
    panTo(position: unknown) {
      panCalls.push(position);
    },
  };
  const L = {
    divIcon(options: unknown) {
      return options;
    },
    marker(position: [number, number], options: unknown) {
      markerCreations += 1;
      markerIconHtml = (options as { icon: { html: string } }).icon.html;
      let current = { lat: position[0], lng: position[1] };
      return {
        options,
        addTo(targetMap: typeof map) {
          targetMap.addLayer(this);
          return this;
        },
        bindPopup() {
          return this;
        },
        getLatLng() {
          return current;
        },
        setLatLng(next: [number, number]) {
          current = { lat: next[0], lng: next[1] };
          return this;
        },
      };
    },
  };

  const context: Record<string, unknown> = {};
  runInNewContext(
    `${USER_LOCATION_MARKER_SCRIPT}\nthis.createController = createUserLocationMarkerController;`,
    context
  );
  const createController = context.createController as (
    leaflet: typeof L,
    leafletMap: typeof map,
    options: Record<string, unknown>
  ) => {
    update: (
      latitude: number,
      longitude: number,
      follow: boolean,
      sessionId: number | null,
      accuracyMeters: number,
      timestampMs: number,
      forceVisible?: boolean,
      headingDegrees?: number | null,
      moving?: boolean
    ) => boolean;
    getMarker: () => object | null;
    getPosition: () => { latitude: number; longitude: number } | null;
    cancelAnimation: () => void;
    ensureVisible: () => void;
    getCharacterState: () => {
      moving: boolean;
      headingDegrees: number | null;
    };
    restore: (
      latitude: number,
      longitude: number,
      accuracyMeters: number,
      sessionId: number
    ) => boolean;
  };

  const controller = createController(L, map, {
    now: () => epochNow,
    frameNow: () => frameNow,
    requestFrame(callback: (timestamp: number) => void) {
      const id = ++nextFrameId;
      frames.set(id, callback);
      return id;
    },
    cancelFrame(id: number) {
      frames.delete(id);
    },
    maximumAccuracyMeters: 40,
    maximumReadingAgeMs: 15_000,
    maximumFutureSkewMs: 5_000,
    getActiveSession: () => activeSession,
    isFollowingUser: () => followUser,
    isLocationVisible: () => locationVisible || activeSession !== null,
  });

  return {
    controller,
    layers,
    map,
    panCalls,
    get markerCreations() {
      return markerCreations;
    },
    get markerIconHtml() {
      return markerIconHtml;
    },
    set activeSession(value: number | null) {
      activeSession = value;
    },
    set followUser(value: boolean) {
      followUser = value;
    },
    set locationVisible(value: boolean) {
      locationVisible = value;
    },
    set epochNow(value: number) {
      epochNow = value;
    },
    advanceAnimationTo(timestamp: number) {
      frameNow = timestamp;
      const pendingFrames = [...frames.values()];
      frames.clear();
      pendingFrames.forEach(callback => callback(timestamp));
    },
  };
}

test('updates one existing Leaflet marker with smoothed filtered coordinates', () => {
  const harness = createHarness();
  const filter = new AccuracyAwareGpsFilter();
  const firstTimestamp = Date.now();
  const first = filter.filter({
    latitude: 8,
    longitude: 124,
    accuracyMeters: 4,
    timestampMs: firstTimestamp,
  });
  const second = filter.filter({
    latitude: 8.0001,
    longitude: 124.0001,
    accuracyMeters: 4,
    timestampMs: firstTimestamp + 1000,
  });

  assert.equal(first.accepted, true);
  assert.equal(second.accepted, true);
  assert.notEqual(second.latitude, 8.0001);
  harness.epochNow = firstTimestamp + 1000;

  assert.equal(
    harness.controller.update(
      first.latitude,
      first.longitude,
      true,
      7,
      first.accuracyMeters,
      first.timestampMs
    ),
    true
  );
  const originalMarker = harness.controller.getMarker();
  assert.equal(
    harness.controller.update(
      second.latitude,
      second.longitude,
      true,
      7,
      second.accuracyMeters,
      second.timestampMs
    ),
    true
  );
  [50, 100, 150, 200, 250, 300, 400].forEach(time =>
    harness.advanceAnimationTo(time)
  );

  assert.equal(harness.markerCreations, 1);
  assert.equal(harness.layers.size, 1);
  assert.equal(harness.controller.getMarker(), originalMarker);
  const displayedPosition = harness.controller.getPosition();
  assert.ok(displayedPosition);
  assert.equal(displayedPosition.latitude, second.latitude);
  assert.equal(displayedPosition.longitude, second.longitude);
  assert.equal(harness.panCalls.length, 2);
  assert.equal(harness.map.panTo instanceof Function, true);
});

test('rejects invalid, inaccurate, stale, and inactive-session marker updates', () => {
  const harness = createHarness();
  const now = Date.now();
  harness.epochNow = now;
  assert.equal(
    harness.controller.update(8, 124, false, 7, 5, now),
    true
  );
  const initialPosition = harness.controller.getPosition();

  assert.equal(
    harness.controller.update(91, 124, false, 7, 5, now),
    false
  );
  assert.equal(
    harness.controller.update(8.1, 124.1, false, 7, 41, now),
    false
  );
  assert.equal(
    harness.controller.update(8.1, 124.1, false, 7, 5, now - 20_000),
    false
  );
  harness.activeSession = null;
  harness.controller.cancelAnimation();
  assert.equal(
    harness.controller.update(8.1, 124.1, false, 7, 5, now),
    false
  );

  assert.deepEqual(harness.controller.getPosition(), initialPosition);
  assert.equal(harness.markerCreations, 1);
  assert.equal(harness.layers.size, 1);
});

test('stale callbacks cannot restore a marker after navigation cancellation', () => {
  const harness = createHarness();
  const now = Date.now();
  harness.controller.update(8, 124, false, 7, 5, now);
  const marker = harness.controller.getMarker();

  harness.activeSession = null;
  assert.equal(harness.controller.restore(8.1, 124.1, 5, 7), false);
  assert.equal(harness.controller.getMarker(), marker);
  assert.equal(harness.layers.has(marker as object), true);
});

test('map reload restores the last accepted marker in the active session', () => {
  const firstMap = createHarness();
  const now = Date.now();
  assert.equal(firstMap.controller.update(8, 124, false, 7, 5, now), true);
  const storedPosition = firstMap.controller.getPosition();
  assert.ok(storedPosition);

  const restoredMap = createHarness();
  assert.equal(
    restoredMap.controller.restore(
      storedPosition.latitude,
      storedPosition.longitude,
      5,
      7
    ),
    true
  );
  assert.equal(restoredMap.markerCreations, 1);
  assert.equal(restoredMap.layers.size, 1);
  assert.equal(
    restoredMap.controller.getPosition()?.latitude,
    storedPosition.latitude
  );
  assert.equal(
    restoredMap.controller.getPosition()?.longitude,
    storedPosition.longitude
  );
});

test('map touch, drag, and zoom keep the single blue marker and navigation card', () => {
  const harness = createHarness();
  const state = new NavigationMapState();
  state.setRoute(
    [
      { latitude: 8, longitude: 124 },
      { latitude: 8.001, longitude: 124.001 },
    ],
    'building-1'
  );
  state.startNavigation(7);
  const now = Date.now();
  assert.equal(harness.controller.update(8, 124, false, 7, 5, now), true);
  const marker = harness.controller.getMarker();

  for (const interaction of ['mapPress', 'drag', 'zoom'] as const) {
    assert.equal(state.handleMapInteraction(interaction), true);
    harness.controller.ensureVisible();
    assert.equal(state.isNavigationActive(), true);
    assert.equal(
      shouldKeepNavigationPresentation(
        state.isNavigationActive(),
        false,
        state.getDestinationId() !== null
      ),
      true
    );
    assert.equal(harness.controller.getMarker(), marker);
    assert.equal(harness.layers.has(marker as object), true);
  }
  assert.equal(harness.markerCreations, 1);
});

test('animates the local walking character and smooths reliable headings', () => {
  const harness = createHarness();
  const now = Date.now();
  harness.epochNow = now;

  assert.equal(
    harness.controller.update(8, 124, false, 7, 5, now, true, 350, false),
    true
  );
  assert.equal(harness.controller.getCharacterState().moving, false);
  assert.equal(harness.controller.getCharacterState().headingDegrees, 350);

  assert.equal(
    harness.controller.update(8.0001, 124.0001, false, 7, 5, now + 1, true, 10, true),
    true
  );
  const character = harness.controller.getCharacterState();
  assert.equal(character.moving, true);
  assert.ok(character.headingDegrees !== null);
  assert.ok(character.headingDegrees > 350 && character.headingDegrees < 360);
  assert.match(harness.markerIconHtml, /walker-leg/);
  assert.match(harness.markerIconHtml, /<svg/);

  harness.controller.update(
    8.0001,
    124.0001,
    false,
    7,
    5,
    now + 2,
    true,
    -1,
    false
  );
  assert.equal(harness.controller.getCharacterState().moving, false);
  assert.equal(
    harness.controller.getCharacterState().headingDegrees,
    character.headingDegrees
  );
});

test('pausing follow prevents GPS camera updates until recenter resumes it', () => {
  const harness = createHarness();
  const now = Date.now();
  harness.epochNow = now + 2;

  harness.controller.update(8, 124, true, 7, 5, now);
  assert.equal(harness.panCalls.length, 1);

  harness.followUser = false;
  harness.controller.update(8.0001, 124.0001, true, 7, 5, now + 1);
  assert.equal(harness.panCalls.length, 1);
  harness.advanceAnimationTo(400);
  assert.equal(harness.controller.getPosition()?.latitude, 8.0001);
  assert.equal(harness.controller.getPosition()?.longitude, 124.0001);

  harness.followUser = true;
  harness.controller.update(8.0002, 124.0002, true, 7, 5, now + 2);
  assert.equal(harness.panCalls.length, 2);
});

test('keeps marker visibility independent of route-layer updates', () => {
  const harness = createHarness();
  const now = Date.now();
  assert.equal(
    harness.controller.update(8, 124, false, 7, 5, now),
    true
  );

  const marker = harness.controller.getMarker();
  harness.locationVisible = false;
  harness.map.removeLayer(marker as object);
  harness.controller.ensureVisible();
  harness.controller.update(8.0001, 124.0001, true, 7, 5, now + 1);

  assert.equal(harness.controller.getMarker(), marker);
  assert.equal(harness.layers.has(marker as object), true);
  assert.equal(harness.markerCreations, 1);
});
