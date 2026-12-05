/** Validates and smooths GPS readings to reject stale or noisy location fixes. */
export type GpsCoordinate = {
  latitude: number;
  longitude: number;
};

export type GpsReading = GpsCoordinate & {
  accuracyMeters: number;
  timestampMs: number;
};

export type FilteredGps = GpsReading & {
  raw: GpsCoordinate;
  accepted: boolean;
  rejectedReason?: string;
};

export const GPS_FILTER_DEFAULTS = {
  maximumAccuracyMeters: 40,
  maximumJumpMeters: 100,
  jumpAccuracyMeters: 12,
  minimumMotionMeters: 0.8,
};

export const GPS_READING_MAX_AGE_MS = 15_000;
export const GPS_READING_MAX_FUTURE_SKEW_MS = 5_000;

export function isFreshGpsReading(
  timestampMs: number,
  nowMs = Date.now()
): boolean {
  return (
    Number.isFinite(timestampMs) &&
    timestampMs > 0 &&
    Number.isFinite(nowMs) &&
    nowMs - timestampMs <= GPS_READING_MAX_AGE_MS &&
    timestampMs - nowMs <= GPS_READING_MAX_FUTURE_SKEW_MS
  );
}

export function isValidGpsCoordinate(
  latitude: number,
  longitude: number
): boolean {
  return (
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    latitude >= -90 &&
    latitude <= 90 &&
    longitude >= -180 &&
    longitude <= 180
  );
}

export function haversineMeters(
  from: GpsCoordinate,
  to: GpsCoordinate
): number {
  const toRadians = (value: number) => (value * Math.PI) / 180;
  const latitude1 = toRadians(from.latitude);
  const latitude2 = toRadians(to.latitude);
  const deltaLatitude = toRadians(to.latitude - from.latitude);
  const deltaLongitude = toRadians(to.longitude - from.longitude);
  const a =
    Math.sin(deltaLatitude / 2) ** 2 +
    Math.cos(latitude1) *
      Math.cos(latitude2) *
      Math.sin(deltaLongitude / 2) ** 2;
  return 6_371_008.8 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export class AccuracyAwareGpsFilter {
  private previous: GpsReading | null = null;
  private lastTimestampMs: number | null = null;
  private readonly options;

  constructor(options = GPS_FILTER_DEFAULTS) {
    this.options = options;
  }

  filter(reading: GpsReading, nowMs = reading.timestampMs): FilteredGps {
    const raw = {
      latitude: reading.latitude,
      longitude: reading.longitude,
    };
    const reject = (rejectedReason: string): FilteredGps => ({
      ...(this.previous ?? reading),
      raw,
      accepted: false,
      rejectedReason,
    });

    if (!isFreshGpsReading(reading.timestampMs, nowMs)) {
      return reject('stale-timestamp');
    }

    if (
      this.lastTimestampMs !== null &&
      reading.timestampMs <= this.lastTimestampMs
    ) {
      return reject('duplicate-or-out-of-order-timestamp');
    }
    if (!isValidGpsCoordinate(raw.latitude, raw.longitude)) {
      return reject('invalid-coordinate');
    }

    if (
      !Number.isFinite(reading.accuracyMeters) ||
      reading.accuracyMeters <= 0 ||
      reading.accuracyMeters > this.options.maximumAccuracyMeters
    ) {
      return reject('poor-accuracy');
    }

    if (!this.previous) {
      this.previous = reading;
      this.lastTimestampMs = reading.timestampMs;
      return { ...reading, raw, accepted: true };
    }

    const jumpDistance = haversineMeters(this.previous, reading);
    const allowedJump =
      this.options.maximumJumpMeters +
      Math.max(reading.accuracyMeters, this.previous.accuracyMeters);
    if (jumpDistance > allowedJump) {
      return {
        ...this.previous,
        raw,
        accepted: false,
        rejectedReason: 'gps-jump',
      };
    }

    const smoothing = Math.min(
      0.6,
      Math.max(
        0.15,
        reading.accuracyMeters /
          (reading.accuracyMeters + this.options.jumpAccuracyMeters)
      )
    );
    const filtered = {
      latitude:
        this.previous.latitude * smoothing +
        reading.latitude * (1 - smoothing),
      longitude:
        this.previous.longitude * smoothing +
        reading.longitude * (1 - smoothing),
      accuracyMeters: Math.max(
        reading.accuracyMeters,
        this.previous.accuracyMeters
      ),
      timestampMs: reading.timestampMs,
    };

    if (
      haversineMeters(this.previous, filtered) <
      this.options.minimumMotionMeters
    ) {
      this.lastTimestampMs = reading.timestampMs;
      return {
        ...this.previous,
        raw,
        accepted: true,
      };
    }

    this.previous = filtered;
    this.lastTimestampMs = reading.timestampMs;
    return { ...filtered, raw, accepted: true };
  }

  reset(): void {
    this.previous = null;
    this.lastTimestampMs = null;
  }
}
