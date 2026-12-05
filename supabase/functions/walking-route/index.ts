/** Edge Function that proxies walking-route requests to the configured provider. */
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

Deno.serve(async request => {
  if (request.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (request.method !== 'POST') {
    return jsonResponse(405, { error: 'Method not allowed.' });
  }

  const orsApiKey = Deno.env.get('ORS_API_KEY');
  if (!orsApiKey) {
    return jsonResponse(500, { error: 'Routing is not configured.' });
  }

  let body: {
    coordinates?: [number, number][];
  };
  try {
    body = await request.json();
  } catch {
    return jsonResponse(400, { error: 'Invalid route request.' });
  }

  if (
    !Array.isArray(body.coordinates) ||
    body.coordinates.length !== 2 ||
    body.coordinates.some(
      coordinate =>
        !Array.isArray(coordinate) ||
        coordinate.length !== 2 ||
        !Number.isFinite(coordinate[0]) ||
        !Number.isFinite(coordinate[1]) ||
        coordinate[1] < -90 ||
        coordinate[1] > 90 ||
        coordinate[0] < -180 ||
        coordinate[0] > 180
    )
  ) {
    return jsonResponse(400, { error: 'Route coordinates are invalid.' });
  }

  let routeResponse: Response;
  try {
    routeResponse = await fetch(
      'https://api.heigit.org/openrouteservice/v2/directions/foot-walking/geojson',
      {
        method: 'POST',
        headers: {
          Authorization: orsApiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          coordinates: body.coordinates,
          instructions: true,
          instructions_format: 'text',
          language: 'en',
        }),
      }
    );
  } catch {
    return jsonResponse(502, {
      error: 'Unable to reach the routing provider.',
    });
  }

  const responseBody = await routeResponse.text();
  if (routeResponse.ok) {
    try {
      return jsonResponse(routeResponse.status, JSON.parse(responseBody));
    } catch {
      return jsonResponse(502, {
        error: 'The routing provider returned an invalid response.',
      });
    }
  }

  try {
    if (responseBody.trim().startsWith('{')) {
      const payload = JSON.parse(responseBody) as {
        error?: unknown;
        message?: unknown;
      };
      const message =
        typeof payload.error === 'string'
          ? payload.error
          : typeof payload.message === 'string'
            ? payload.message
            : 'The routing provider request failed.';
      return jsonResponse(routeResponse.status, { error: message });
    }
  } catch {
    // Fall through to a concise provider-independent response.
  }

  const statusMessage =
    routeResponse.status === 410
      ? 'The routing endpoint is no longer available.'
      : routeResponse.status === 401 || routeResponse.status === 403
        ? 'The routing provider rejected authorization.'
        : routeResponse.status === 429
          ? 'The routing provider is receiving too many requests.'
          : routeResponse.status >= 500
            ? 'The routing provider is temporarily unavailable.'
            : 'The routing provider request failed.';
  return jsonResponse(routeResponse.status, { error: statusMessage });
});
