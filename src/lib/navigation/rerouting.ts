/** Applies hysteresis to off-route readings to avoid rerouting on GPS noise. */
export type OffRouteState = {
  consecutiveOffRoute: number;
  consecutiveOnRoute: number;
  isOffRoute: boolean;
};

export class OffRouteHysteresis {
  private readonly offRouteReadings: number;
  private readonly onRouteReadings: number;

  constructor(offRouteReadings = 3, onRouteReadings = 2) {
    this.offRouteReadings = offRouteReadings;
    this.onRouteReadings = onRouteReadings;
  }

  update(
    state: OffRouteState,
    isOffRouteReading: boolean
  ): OffRouteState {
    if (isOffRouteReading) {
      const consecutiveOffRoute = state.consecutiveOffRoute + 1;
      return {
        consecutiveOffRoute,
        consecutiveOnRoute: 0,
        isOffRoute:
          state.isOffRoute ||
          consecutiveOffRoute >= this.offRouteReadings,
      };
    }

    const consecutiveOnRoute = state.consecutiveOnRoute + 1;
    return {
      consecutiveOffRoute: 0,
      consecutiveOnRoute,
      isOffRoute:
        state.isOffRoute
          ? consecutiveOnRoute < this.onRouteReadings
          : false,
    };
  }
}

export function canReroute(
  nowMs: number,
  lastRerouteAtMs: number,
  cooldownMs = 15_000
): boolean {
  return nowMs - lastRerouteAtMs >= cooldownMs;
}
