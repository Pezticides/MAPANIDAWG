
/** Requests walking routes and normalizes provider responses for navigation. */
export type Coordinates = {
  latitude: number;
  longitude: number;
};

export type WalkingStep = {
  instruction: string;
  distance: number;
  duration: number;
  type: number;
  wayPoints: [number, number];
};

export type WalkingRoute = {
  coordinates: Coordinates[];
  distance: number;
  duration: number;
  steps: WalkingStep[];
};

const ORS_URL =
  'https://api.heigit.org/openrouteservice/v2/directions/foot-walking/geojson';

type OrsStep = {
  instruction?: string;
  distance?: number;
  duration?: number;
  type?: number;
  way_points?: [number, number];
};

type OrsResponse = {
  features?: {
    geometry?: { coordinates?: [number, number][] };
    properties?: {
      summary?: { distance?: number; duration?: number };
      segments?: { steps?: OrsStep[] }[];
    };
  }[];
};

function getRouteRequestConfig(): {
  url: string;
  headers: Record<string, string>;
} {
  const proxyUrl = process.env.EXPO_PUBLIC_ORS_PROXY_URL?.trim();
  const apiKey = process.env.EXPO_PUBLIC_ORS_API_KEY?.trim();

  // Prefer the Supabase proxy so the routing-provider credential stays server-side.
  if (proxyUrl) {
    let parsedProxyUrl: URL;
    try {
      parsedProxyUrl = new URL(proxyUrl);
    } catch {
      throw new Error('Invalid EXPO_PUBLIC_ORS_PROXY_URL.');
    }

    if (
      parsedProxyUrl.protocol !== 'https:' ||
      !parsedProxyUrl.hostname.endsWith('.supabase.co') ||
      parsedProxyUrl.pathname !== '/functions/v1/walking-route' ||
      parsedProxyUrl.username ||
      parsedProxyUrl.password ||
      parsedProxyUrl.search ||
      parsedProxyUrl.hash
    ) {
      throw new Error('Invalid EXPO_PUBLIC_ORS_PROXY_URL.');
    }

    const supabaseKey =
      process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };

    if (supabaseKey) {
      headers.apikey = supabaseKey;
      headers.Authorization = `Bearer ${supabaseKey}`;
    }

    return {
      url: parsedProxyUrl.toString(),
      headers,
    };
  }

  if (!apiKey) {
    throw new Error(
      'Please add EXPO_PUBLIC_ORS_API_KEY=your-key to mapa/.env or set EXPO_PUBLIC_ORS_PROXY_URL=https://<project>.supabase.co/functions/v1/walking-route. Restart Expo after updating your environment.'
    );
  }

  return {
    url: ORS_URL,
    headers: {
      Authorization: apiKey,
      'Content-Type': 'application/json',
    },
  };
}

function truncateDebugText(value: string, maxLength = 500): string {
  const normalized = value.replace(/\s+/g, ' ').trim();
  if (!normalized) {
    return '';
  }
  return normalized.length > maxLength
    ? `${normalized.slice(0, maxLength)}...`
    : normalized;
}

export async function getWalkingRoute(
  start: Coordinates,
  destination: Coordinates
): Promise<WalkingRoute> {
  const requestConfig = getRouteRequestConfig();

  let response: Response;
  try {
    response = await fetch(requestConfig.url, {
      method: 'POST',
      headers: requestConfig.headers,
      body: JSON.stringify({
        // The directions API expects GeoJSON order: longitude, then latitude.
        coordinates: [
          [start.longitude, start.latitude],
          [destination.longitude, destination.latitude],
        ],
        instructions: true,
        instructions_format: 'text',
        language: 'en',
      }),
    });
  } catch {
    throw new Error(
      'Unable to reach the walking route service. Check your internet connection and try again.'
    );
  }

  if (!response.ok) {
    let apiMessage = '';
    let responseBody = '';
    const contentType = response.headers.get('content-type') ?? '';

    try {
      responseBody = await response.text();
      if (contentType.includes('application/json')) {
        const errorPayload = JSON.parse(responseBody) as {
          error?: unknown;
          message?: unknown;
        };
        const errorValue =
          typeof errorPayload.error === 'string'
            ? errorPayload.error
            : typeof errorPayload.message === 'string'
              ? errorPayload.message
              : '';
        apiMessage = errorValue;
      }
    } catch {
      apiMessage = '';
    }

    let statusMessage: string;
    if (
      response.status === 404 &&
      requestConfig.url.includes('/functions/v1/walking-route')
    ) {
      statusMessage =
        'The Supabase walking-route function is not deployed or its project URL is incorrect.';
    } else if (apiMessage) {
      statusMessage = apiMessage;
    } else if (response.status === 410) {
      statusMessage = 'The routing endpoint is no longer available.';
    } else if (response.status === 401 || response.status === 403) {
      statusMessage = 'The routing service rejected authorization.';
    } else if (response.status === 404) {
      statusMessage = 'The routing endpoint was not found.';
    } else if (response.status === 429) {
      statusMessage = 'The routing service is receiving too many requests.';
    } else if (response.status >= 500) {
      statusMessage = 'The routing service is temporarily unavailable.';
    } else {
      statusMessage = 'The walking route request failed.';
    }

    console.warn('Walking route request failed', {
      status: response.status,
      statusText: response.statusText,
      method: 'POST',
      url: requestConfig.url,
      contentType,
      responseBody: truncateDebugText(responseBody),
    });
    throw new Error(
      `Walking route request failed (${response.status}): ${statusMessage}`
    );
  }

  let data: OrsResponse;
  try {
    data = (await response.json()) as OrsResponse;
  } catch {
    throw new Error('The routing service returned an invalid response.');
  }

  const feature = data.features?.[0];

  if (!feature) {
    throw new Error('No walking route was found.');
  }

  const rawCoordinates =
    feature.geometry?.coordinates;

  const summary =
    feature.properties?.summary;

  const segments =
    feature.properties?.segments ?? [];

  if (
    !rawCoordinates ||
    !summary ||
    typeof summary.distance !== 'number' ||
    typeof summary.duration !== 'number'
  ) {
    throw new Error('The routing service returned invalid route data.');
  }

  const coordinates: Coordinates[] = rawCoordinates.map(
    // Convert provider [longitude, latitude] tuples to app coordinate objects.
    ([longitude, latitude]) => ({ latitude, longitude })
  );

  const steps: WalkingStep[] = segments.flatMap(segment =>
    (segment.steps ?? []).map(step => ({
      instruction: step.instruction ?? '',
      distance: step.distance ?? 0,
      duration: step.duration ?? 0,
      type: step.type ?? 0,
      wayPoints: [step.way_points?.[0] ?? 0, step.way_points?.[1] ?? 0],
    }))
  );

  return {
    coordinates,
    distance: summary.distance,
    duration: summary.duration,
    steps,
  };
}
