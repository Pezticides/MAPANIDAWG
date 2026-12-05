/** Verifies when a selected destination is eligible for walking navigation. */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  getNavigationEligibility,
  VERIFIED_NAVIGATION_BUILDING_IDS,
} from '../../data/navigation/verifiedBuildings.ts';
import { getWalkingRoute } from '../walkingDirections.ts';

const origin = { latitude: 8.4855, longitude: 124.656 };
const destination = { latitude: 8.486, longitude: 124.657 };

function routeResponse() {
  return new Response(
    JSON.stringify({
      features: [
        {
          geometry: {
            coordinates: [
              [origin.longitude, origin.latitude],
              [destination.longitude, destination.latitude],
            ],
          },
          properties: {
            summary: { distance: 100, duration: 80 },
            segments: [
              {
                steps: [
                  {
                    instruction: 'Continue',
                    distance: 100,
                    duration: 80,
                    type: 0,
                    way_points: [0, 1],
                  },
                ],
              },
            ],
          },
        },
      ],
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  );
}

test('allows explicitly approved destinations as verified', () => {
  const eligibility = getNavigationEligibility(
    'verified-building',
    destination,
    ['verified-building']
  );
  assert.deepEqual(eligibility, {
    mode: 'VERIFIED',
    canNavigate: true,
  });
  assert.equal(VERIFIED_NAVIGATION_BUILDING_IDS.length, 0);
});

test('allows unverified destinations with valid coordinates approximately', () => {
  assert.deepEqual(
    getNavigationEligibility('unverified-building', destination),
    { mode: 'APPROXIMATE', canNavigate: true }
  );
});

test('rejects unverified destinations with invalid coordinates', () => {
  assert.deepEqual(
    getNavigationEligibility('invalid-building', {
      latitude: 91,
      longitude: 124,
    }),
    { mode: 'UNAVAILABLE', canNavigate: false }
  );
});

test('routes approximate destinations through OpenRouteService only', async () => {
  const originalFetch = globalThis.fetch;
  const originalProxyUrl = process.env.EXPO_PUBLIC_ORS_PROXY_URL;
  const originalDevKey = process.env.EXPO_PUBLIC_ORS_API_KEY;
  delete process.env.EXPO_PUBLIC_ORS_PROXY_URL;
  process.env.EXPO_PUBLIC_ORS_API_KEY = 'test-development-key';
  let requestUrl = '';
  let authorization = '';
  const requestBodyRef: {
    current: { coordinates?: number[][] } | null;
  } = { current: null };
  globalThis.fetch = (async (input, init) => {
    requestUrl = String(input);
    authorization = new Headers(init?.headers).get('Authorization') ?? '';
    requestBodyRef.current = JSON.parse(String(init?.body));
    return routeResponse();
  }) as typeof fetch;

  try {
    const eligibility = getNavigationEligibility(
      'unverified-building',
      destination
    );
    assert.equal(eligibility.mode, 'APPROXIMATE');
    const route = await getWalkingRoute(origin, destination);

    assert.equal(
      requestUrl,
      'https://api.heigit.org/openrouteservice/v2/directions/foot-walking/geojson'
    );
    assert.equal(authorization, 'test-development-key');
    assert.deepEqual(requestBodyRef.current?.coordinates, [
      [origin.longitude, origin.latitude],
      [destination.longitude, destination.latitude],
    ]);
    assert.deepEqual(route.coordinates, [origin, destination]);
  } finally {
    if (originalProxyUrl === undefined) {
      delete process.env.EXPO_PUBLIC_ORS_PROXY_URL;
    } else {
      process.env.EXPO_PUBLIC_ORS_PROXY_URL = originalProxyUrl;
    }
    if (originalDevKey === undefined) {
      delete process.env.EXPO_PUBLIC_ORS_API_KEY;
    } else {
      process.env.EXPO_PUBLIC_ORS_API_KEY = originalDevKey;
    }
    globalThis.fetch = originalFetch;
  }
});

test('uses the configured Supabase walking-route proxy with the ORS request shape', async () => {
  const originalFetch = globalThis.fetch;
  const originalProxyUrl = process.env.EXPO_PUBLIC_ORS_PROXY_URL;
  const originalDevKey = process.env.EXPO_PUBLIC_ORS_API_KEY;
  const originalSupabaseKey =
    process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  process.env.EXPO_PUBLIC_ORS_PROXY_URL =
    'https://project-ref.supabase.co/functions/v1/walking-route';
  process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY =
    'test-supabase-publishable-key';
  delete process.env.EXPO_PUBLIC_ORS_API_KEY;
  let requestUrl = '';
  let requestMethod = '';
  let requestContentType = '';
  let requestApiKey = '';
  let requestAuthorization = '';
  const requestBodyRef: {
    current: { coordinates?: number[][]; instructions?: boolean; instructions_format?: string; language?: string } | null;
  } = { current: null };
  globalThis.fetch = (async (input, init) => {
    requestUrl = String(input);
    requestMethod = init?.method ?? '';
    requestContentType =
      new Headers(init?.headers).get('Content-Type') ?? '';
    requestApiKey = new Headers(init?.headers).get('apikey') ?? '';
    requestAuthorization =
      new Headers(init?.headers).get('Authorization') ?? '';
    requestBodyRef.current = JSON.parse(String(init?.body));
    return routeResponse();
  }) as typeof fetch;

  try {
    const route = await getWalkingRoute(origin, destination);
    assert.equal(
      requestUrl,
      'https://project-ref.supabase.co/functions/v1/walking-route'
    );
    assert.equal(requestMethod, 'POST');
    assert.equal(requestContentType, 'application/json');
    assert.equal(requestApiKey, 'test-supabase-publishable-key');
    assert.equal(
      requestAuthorization,
      'Bearer test-supabase-publishable-key'
    );
    assert.deepEqual(requestBodyRef.current, {
      coordinates: [
        [origin.longitude, origin.latitude],
        [destination.longitude, destination.latitude],
      ],
      instructions: true,
      instructions_format: 'text',
      language: 'en',
    });
    assert.deepEqual(route.coordinates, [origin, destination]);
  } finally {
    if (originalProxyUrl === undefined) {
      delete process.env.EXPO_PUBLIC_ORS_PROXY_URL;
    } else {
      process.env.EXPO_PUBLIC_ORS_PROXY_URL = originalProxyUrl;
    }
    if (originalDevKey === undefined) {
      delete process.env.EXPO_PUBLIC_ORS_API_KEY;
    } else {
      process.env.EXPO_PUBLIC_ORS_API_KEY = originalDevKey;
    }
    if (originalSupabaseKey === undefined) {
      delete process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    } else {
      process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY = originalSupabaseKey;
    }
    globalThis.fetch = originalFetch;
  }
});

test('rejects malformed proxy URLs without attempting a network request', async () => {
  const originalProxyUrl = process.env.EXPO_PUBLIC_ORS_PROXY_URL;
  const originalDevKey = process.env.EXPO_PUBLIC_ORS_API_KEY;
  process.env.EXPO_PUBLIC_ORS_PROXY_URL =
    'http://example.test/not-the-routing-function';
  delete process.env.EXPO_PUBLIC_ORS_API_KEY;

  try {
    await assert.rejects(
      getWalkingRoute(origin, destination),
      /Invalid EXPO_PUBLIC_ORS_PROXY_URL/
    );
  } finally {
    if (originalProxyUrl === undefined) {
      delete process.env.EXPO_PUBLIC_ORS_PROXY_URL;
    } else {
      process.env.EXPO_PUBLIC_ORS_PROXY_URL = originalProxyUrl;
    }
    if (originalDevKey === undefined) {
      delete process.env.EXPO_PUBLIC_ORS_API_KEY;
    } else {
      process.env.EXPO_PUBLIC_ORS_API_KEY = originalDevKey;
    }
  }
});

test('reports actionable setup instructions when no route configuration exists', async () => {
  const originalProxyUrl = process.env.EXPO_PUBLIC_ORS_PROXY_URL;
  const originalDevKey = process.env.EXPO_PUBLIC_ORS_API_KEY;
  delete process.env.EXPO_PUBLIC_ORS_PROXY_URL;
  delete process.env.EXPO_PUBLIC_ORS_API_KEY;

  try {
    await assert.rejects(
      getWalkingRoute(origin, destination),
      /add EXPO_PUBLIC_ORS_API_KEY=.*mapa\/\.env.*EXPO_PUBLIC_ORS_PROXY_URL=.*functions\/v1\/walking-route.*Restart Expo/
    );
  } finally {
    if (originalProxyUrl === undefined) {
      delete process.env.EXPO_PUBLIC_ORS_PROXY_URL;
    } else {
      process.env.EXPO_PUBLIC_ORS_PROXY_URL = originalProxyUrl;
    }
    if (originalDevKey === undefined) {
      delete process.env.EXPO_PUBLIC_ORS_API_KEY;
    } else {
      process.env.EXPO_PUBLIC_ORS_API_KEY = originalDevKey;
    }
  }
});

test('reports OpenRouteService failures instead of providing a graph route', async () => {
  const originalFetch = globalThis.fetch;
  const originalProxyUrl = process.env.EXPO_PUBLIC_ORS_PROXY_URL;
  const originalDevKey = process.env.EXPO_PUBLIC_ORS_API_KEY;
  delete process.env.EXPO_PUBLIC_ORS_PROXY_URL;
  process.env.EXPO_PUBLIC_ORS_API_KEY = 'test-development-key';
  globalThis.fetch = (async () =>
    new Response('service unavailable', { status: 503 })) as typeof fetch;

  try {
    await assert.rejects(
      getWalkingRoute(origin, destination),
      /Walking route request failed \(503\)/
    );
  } finally {
    if (originalProxyUrl === undefined) {
      delete process.env.EXPO_PUBLIC_ORS_PROXY_URL;
    } else {
      process.env.EXPO_PUBLIC_ORS_PROXY_URL = originalProxyUrl;
    }
    if (originalDevKey === undefined) {
      delete process.env.EXPO_PUBLIC_ORS_API_KEY;
    } else {
      process.env.EXPO_PUBLIC_ORS_API_KEY = originalDevKey;
    }
    globalThis.fetch = originalFetch;
  }
});

test('reports concise messages for deprecated HTML endpoints', async () => {
  const originalFetch = globalThis.fetch;
  const originalProxyUrl = process.env.EXPO_PUBLIC_ORS_PROXY_URL;
  const originalDevKey = process.env.EXPO_PUBLIC_ORS_API_KEY;
  delete process.env.EXPO_PUBLIC_ORS_PROXY_URL;
  process.env.EXPO_PUBLIC_ORS_API_KEY = 'test-development-key';
  globalThis.fetch = (async () =>
    new Response('<html><body>Deprecated endpoint</body></html>', {
      status: 410,
      headers: { 'Content-Type': 'text/html' },
    })) as typeof fetch;

  try {
    await assert.rejects(
      getWalkingRoute(origin, destination),
      /Walking route request failed \(410\): The routing endpoint is no longer available/
    );
  } finally {
    if (originalProxyUrl === undefined) {
      delete process.env.EXPO_PUBLIC_ORS_PROXY_URL;
    } else {
      process.env.EXPO_PUBLIC_ORS_PROXY_URL = originalProxyUrl;
    }
    if (originalDevKey === undefined) {
      delete process.env.EXPO_PUBLIC_ORS_API_KEY;
    } else {
      process.env.EXPO_PUBLIC_ORS_API_KEY = originalDevKey;
    }
    globalThis.fetch = originalFetch;
  }
});

test('identifies an undeployed Supabase walking-route function', async () => {
  const originalFetch = globalThis.fetch;
  const originalProxyUrl = process.env.EXPO_PUBLIC_ORS_PROXY_URL;
  const originalDevKey = process.env.EXPO_PUBLIC_ORS_API_KEY;
  const originalSupabaseKey =
    process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  process.env.EXPO_PUBLIC_ORS_PROXY_URL =
    'https://project-ref.supabase.co/functions/v1/walking-route';
  process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY =
    'test-supabase-publishable-key';
  delete process.env.EXPO_PUBLIC_ORS_API_KEY;
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({ message: 'Requested function was not found' }),
      {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      }
    )) as typeof fetch;

  try {
    await assert.rejects(
      getWalkingRoute(origin, destination),
      /404.*Supabase walking-route function is not deployed/
    );
  } finally {
    if (originalProxyUrl === undefined) {
      delete process.env.EXPO_PUBLIC_ORS_PROXY_URL;
    } else {
      process.env.EXPO_PUBLIC_ORS_PROXY_URL = originalProxyUrl;
    }
    if (originalDevKey === undefined) {
      delete process.env.EXPO_PUBLIC_ORS_API_KEY;
    } else {
      process.env.EXPO_PUBLIC_ORS_API_KEY = originalDevKey;
    }
    if (originalSupabaseKey === undefined) {
      delete process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    } else {
      process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY = originalSupabaseKey;
    }
    globalThis.fetch = originalFetch;
  }
});
