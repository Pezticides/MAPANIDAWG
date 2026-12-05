/** Confirms arrival using consecutive, sufficiently close GPS readings. */
export class ArrivalConfirmation {
  private readonly requiredReadings: number;
  private consecutiveReadings = 0;

  constructor(requiredReadings = 3) {
    this.requiredReadings = requiredReadings;
  }

  update(
    distanceMeters: number,
    accuracyMeters: number,
    matchConfidence: number,
    remainingRouteMeters: number
  ): boolean {
    const arrivalThreshold = Math.min(
      15,
      Math.max(8, accuracyMeters)
    );
    const isCandidate =
      Number.isFinite(distanceMeters) &&
      Number.isFinite(accuracyMeters) &&
      accuracyMeters > 0 &&
      accuracyMeters <= 20 &&
      matchConfidence >= 0.65 &&
      remainingRouteMeters <= 25 &&
      distanceMeters <= arrivalThreshold;

    this.consecutiveReadings = isCandidate
      ? this.consecutiveReadings + 1
      : 0;
    return this.consecutiveReadings >= this.requiredReadings;
  }

  reset(): void {
    this.consecutiveReadings = 0;
  }
}
