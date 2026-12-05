/** Covers GPS acquisition ordering, validity checks, and fallback behavior. */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  acquireCurrentGpsReading,
  type LocationAcquisitionApi,
  type LocationFix,
} from './locationAcquisition.ts';

function createPosition(
  overrides: {
    coords?: Partial<LocationFix['coords']>;
    timestamp?: number;
  } = {}
): LocationFix {
  return {
    coords: {
      latitude: 8.4855,
      longitude: 124.656,
      accuracy: 8,
      ...overrides.coords,
    },
    timestamp: overrides.timestamp ?? Date.now(),
  };
}

function createApi(
  overrides: Partial<LocationAcquisitionApi> = {}
): LocationAcquisitionApi {
  return {
    requestForegroundPermissionsAsync: async () => ({ granted: true }),
    hasServicesEnabledAsync: async () => true,
    getCurrentPositionAsync: async () => createPosition(),
    watchPositionAsync: async () => ({ remove() {} }),
    ...overrides,
  };
}

test('waits after an inaccurate initial fix and accepts a later accurate update', async () => {
  const listenerRef: {
    current: ((position: LocationFix) => void) | null;
  } = { current: null };
  let removed = 0;
  const statuses: string[] = [];
  const api = createApi({
    getCurrentPositionAsync: async () =>
      createPosition({ coords: { accuracy: 75 } }),
    watchPositionAsync: async (_options, listener) => {
      listenerRef.current = listener;
      return { remove() { removed += 1; } };
    },
  });

  const acquisition = acquireCurrentGpsReading(
    api,
    { accuracy: 1, timeoutMs: 200 },
    status => statuses.push(status)
  );
  await new Promise(resolve => setTimeout(resolve, 0));
  listenerRef.current?.(createPosition());

  const result = await acquisition;
  assert.equal(result.status, 'available');
  if (result.status !== 'available') return;
  assert.equal(result.reading.latitude, 8.4855);
  assert.ok(statuses.includes('weak'));
  assert.equal(removed, 1);
});

test('reports denied permission without starting GPS requests', async () => {
  let locationRequests = 0;
  const api = createApi({
    requestForegroundPermissionsAsync: async () => ({ granted: false }),
    getCurrentPositionAsync: async () => {
      locationRequests += 1;
      return createPosition();
    },
    watchPositionAsync: async () => {
      locationRequests += 1;
      return { remove() {} };
    },
  });

  const result = await acquireCurrentGpsReading(api, { accuracy: 1 });
  assert.deepEqual(result, { status: 'permission-denied' });
  assert.equal(locationRequests, 0);
});

test('reports disabled device location services', async () => {
  let locationRequests = 0;
  const api = createApi({
    hasServicesEnabledAsync: async () => false,
    getCurrentPositionAsync: async () => {
      locationRequests += 1;
      return createPosition();
    },
    watchPositionAsync: async () => {
      locationRequests += 1;
      return { remove() {} };
    },
  });

  const result = await acquireCurrentGpsReading(api, { accuracy: 1 });
  assert.deepEqual(result, { status: 'services-disabled' });
  assert.equal(locationRequests, 0);
});

test('distinguishes stale readings from an unavailable fix', async () => {
  const api = createApi({
    getCurrentPositionAsync: async () =>
      createPosition({ timestamp: Date.now() - 30_000 }),
  });

  const stale = await acquireCurrentGpsReading(api, {
    accuracy: 1,
    timeoutMs: 5,
  });
  assert.deepEqual(stale, { status: 'stale' });

  const unavailable = await acquireCurrentGpsReading(
    createApi({
      getCurrentPositionAsync: async () => {
        throw new Error('No current fix');
      },
      watchPositionAsync: async (_options, _listener, onError) => {
        onError?.('No current fix');
        return { remove() {} };
      },
    }),
    { accuracy: 1, timeoutMs: 5 }
  );
  assert.equal(unavailable.status, 'unavailable');
});

test('reports weak signal after waiting for a more accurate fix', async () => {
  const api = createApi({
    getCurrentPositionAsync: async () =>
      createPosition({ coords: { accuracy: 65 } }),
  });

  const result = await acquireCurrentGpsReading(api, {
    accuracy: 1,
    timeoutMs: 5,
  });
  assert.deepEqual(result, {
    status: 'weak',
    bestAccuracyMeters: 65,
  });
});

test('reports weak signal when GPS accuracy is missing', async () => {
  const api = createApi({
    getCurrentPositionAsync: async () =>
      createPosition({ coords: { accuracy: null } }),
  });

  const result = await acquireCurrentGpsReading(api, {
    accuracy: 1,
    timeoutMs: 5,
  });
  assert.deepEqual(result, {
    status: 'weak',
    bestAccuracyMeters: null,
  });
});

test('rejects invalid coordinates instead of returning them as a GPS fix', async () => {
  const api = createApi({
    getCurrentPositionAsync: async () =>
      createPosition({ coords: { latitude: 91 } }),
  });

  const result = await acquireCurrentGpsReading(api, {
    accuracy: 1,
    timeoutMs: 5,
  });
  assert.equal(result.status, 'unavailable');
});

test('cancellation removes the temporary GPS watcher', async () => {
  const controller = new AbortController();
  let removed = 0;
  const api = createApi({
    getCurrentPositionAsync: () => new Promise(() => {}),
    watchPositionAsync: async () => ({
      remove() { removed += 1; },
    }),
  });

  const acquisition = acquireCurrentGpsReading(api, {
    accuracy: 1,
    signal: controller.signal,
  });
  await new Promise(resolve => setTimeout(resolve, 0));
  controller.abort();

  const result = await acquisition;
  assert.deepEqual(result, { status: 'cancelled' });
  assert.equal(removed, 1);
});
