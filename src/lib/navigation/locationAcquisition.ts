/** Obtains a usable current position while filtering weak and stale readings. */
import {
  AccuracyAwareGpsFilter,
  GPS_FILTER_DEFAULTS,
  isFreshGpsReading,
  isValidGpsCoordinate,
  type FilteredGps,
  type GpsReading,
} from './gpsFilter.ts';

export type LocationFix = {
  coords: {
    latitude: number;
    longitude: number;
    accuracy: number | null;
  };
  timestamp: number;
};

export type LocationSubscription = {
  remove(): void;
};

export type LocationAcquisitionApi = {
  requestForegroundPermissionsAsync(): Promise<{ granted: boolean }>;
  hasServicesEnabledAsync(): Promise<boolean>;
  getCurrentPositionAsync(options: {
    accuracy: number;
    mayShowUserSettingsDialog?: boolean;
  }): Promise<LocationFix>;
  watchPositionAsync(
    options: {
      accuracy: number;
      timeInterval: number;
      distanceInterval: number;
      mayShowUserSettingsDialog?: boolean;
    },
    listener: (position: LocationFix) => void,
    errorHandler?: (error: string) => void
  ): Promise<LocationSubscription>;
};

export type LocationAcquisitionStatus =
  | 'idle'
  | 'acquiring'
  | 'available'
  | 'weak'
  | 'stale'
  | 'permission-denied'
  | 'services-disabled'
  | 'unavailable';

export type LocationAcquisitionResult =
  | { status: 'available'; reading: FilteredGps }
  | { status: 'permission-denied' }
  | { status: 'services-disabled' }
  | { status: 'weak'; bestAccuracyMeters: number | null }
  | { status: 'stale' }
  | { status: 'unavailable'; error?: unknown }
  | { status: 'cancelled' };

export type LocationAcquisitionOptions = {
  accuracy: number;
  maximumAccuracyMeters?: number;
  timeoutMs?: number;
  timeIntervalMs?: number;
  distanceIntervalMeters?: number;
  signal?: AbortSignal;
};

export async function acquireCurrentGpsReading(
  api: LocationAcquisitionApi,
  options: LocationAcquisitionOptions,
  onStatus: (status: Extract<
    LocationAcquisitionStatus,
    'acquiring' | 'weak' | 'stale' | 'unavailable'
  >) => void = () => {}
): Promise<LocationAcquisitionResult> {
  if (options.signal?.aborted) return { status: 'cancelled' };

  let permission: { granted: boolean };
  try {
    permission = await api.requestForegroundPermissionsAsync();
  } catch (error) {
    return { status: 'unavailable', error };
  }
  if (options.signal?.aborted) return { status: 'cancelled' };
  if (!permission.granted) return { status: 'permission-denied' };

  let servicesEnabled: boolean;
  try {
    servicesEnabled = await api.hasServicesEnabledAsync();
  } catch (error) {
    return { status: 'unavailable', error };
  }
  if (options.signal?.aborted) return { status: 'cancelled' };
  if (!servicesEnabled) return { status: 'services-disabled' };

  onStatus('acquiring');
  const maximumAccuracyMeters =
    options.maximumAccuracyMeters ??
    GPS_FILTER_DEFAULTS.maximumAccuracyMeters;
  const locationFilter = new AccuracyAwareGpsFilter({
    ...GPS_FILTER_DEFAULTS,
    maximumAccuracyMeters,
  });
  let bestAccuracyMeters: number | null = null;
  let sawWeakReading = false;
  let sawStaleReading = false;
  let lastTimestampMs: number | null = null;
  let lastError: unknown;
  const subscriptionRef: { current: LocationSubscription | null } = {
    current: null,
  };
  let settled = false;
  let resolveResult!: (result: LocationAcquisitionResult) => void;
  const resultPromise = new Promise<LocationAcquisitionResult>(resolve => {
    resolveResult = resolve;
  });

  const finish = (result: LocationAcquisitionResult) => {
    if (settled) return;
    settled = true;
    resolveResult(result);
  };

  const handlePosition = (position: LocationFix) => {
    if (settled) return;
    const reading: GpsReading = {
      latitude: position.coords.latitude,
      longitude: position.coords.longitude,
      accuracyMeters: position.coords.accuracy ?? Number.POSITIVE_INFINITY,
      timestampMs: position.timestamp,
    };
    const recordWeakAccuracy = () => {
      sawWeakReading = true;
      if (
        Number.isFinite(reading.accuracyMeters) &&
        reading.accuracyMeters > 0 &&
        (bestAccuracyMeters === null ||
          reading.accuracyMeters < bestAccuracyMeters)
      ) {
        bestAccuracyMeters = reading.accuracyMeters;
      }
    };

    if (!isFreshGpsReading(reading.timestampMs)) {
      sawStaleReading = true;
      onStatus('stale');
      return;
    }

    if (
      lastTimestampMs !== null &&
      reading.timestampMs <= lastTimestampMs
    ) {
      sawStaleReading = true;
      onStatus('stale');
      return;
    }

    if (!isValidGpsCoordinate(reading.latitude, reading.longitude)) {
      onStatus('unavailable');
      return;
    }

    if (
      !Number.isFinite(reading.accuracyMeters) ||
      reading.accuracyMeters <= 0 ||
      reading.accuracyMeters > maximumAccuracyMeters
    ) {
      recordWeakAccuracy();
      onStatus('weak');
      return;
    }

    const filtered = locationFilter.filter(reading, Date.now());
    if (filtered.accepted) {
      lastTimestampMs = reading.timestampMs;
      finish({ status: 'available', reading: filtered });
      return;
    }

    if (filtered.rejectedReason === 'gps-jump') {
      recordWeakAccuracy();
      onStatus('weak');
    }
  };

  const timeout = setTimeout(() => {
    if (sawWeakReading) {
      finish({ status: 'weak', bestAccuracyMeters });
    } else if (sawStaleReading) {
      finish({ status: 'stale' });
    } else {
      finish({ status: 'unavailable', error: lastError });
    }
  }, options.timeoutMs ?? 20_000);

  const request = Promise.resolve()
    .then(() =>
      api.watchPositionAsync(
        {
          accuracy: options.accuracy,
          timeInterval: options.timeIntervalMs ?? 1_000,
          distanceInterval: options.distanceIntervalMeters ?? 2,
          mayShowUserSettingsDialog: true,
        },
        handlePosition,
        error => {
          lastError = error;
        }
      )
    )
    .then(
      nextSubscription => {
        if (settled || options.signal?.aborted) {
          nextSubscription.remove();
        } else {
          subscriptionRef.current = nextSubscription;
        }
      },
      error => {
        lastError = error;
      }
    );

  const currentPositionRequest = Promise.resolve()
    .then(() =>
      api.getCurrentPositionAsync({
        accuracy: options.accuracy,
        mayShowUserSettingsDialog: true,
      })
    )
    .then(handlePosition, error => {
      lastError = error;
    });

  const handleAbort = () => finish({ status: 'cancelled' });
  if (options.signal?.aborted) {
    handleAbort();
  } else {
    options.signal?.addEventListener('abort', handleAbort, { once: true });
  }

  try {
    return await resultPromise;
  } finally {
    settled = true;
    clearTimeout(timeout);
    options.signal?.removeEventListener('abort', handleAbort);
    subscriptionRef.current?.remove();
    void request;
    void currentPositionRequest;
  }
}
