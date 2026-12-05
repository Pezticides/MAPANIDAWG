/** Tracks map selection and active destination state independently of rendering. */
import {
  isValidGpsCoordinate,
  type GpsCoordinate,
  type GpsReading,
} from './gpsFilter.ts';

export type NavigationRouteLayers = {
  revision: number;
  destinationId: string | null;
  traveledCoordinates: GpsCoordinate[];
  remainingCoordinates: GpsCoordinate[];
};

export function shouldKeepNavigationPresentation(
  isNavigating: boolean,
  arrivalConfirmed: boolean,
  hasDestination: boolean
): boolean {
  return hasDestination && (isNavigating || arrivalConfirmed);
}

export class NavigationMapState {
  private routeCoordinates: GpsCoordinate[] = [];
  private destinationId: string | null = null;
  private routeRevision = 0;
  private sessionId: number | null = null;
  private userLocation: GpsReading | null = null;
  private followingUser = false;
  private hasProgress = false;
  private traveledMeters = 0;
  private matchedSegmentIndex = -1;
  private matchedPosition: GpsCoordinate | null = null;

  setRoute(
    coordinates: GpsCoordinate[],
    destinationId: string | null
  ): NavigationRouteLayers {
    this.routeRevision += 1;
    this.routeCoordinates = coordinates.map(point => ({ ...point }));
    this.destinationId = destinationId;
    this.resetProgress();
    return this.getRouteLayers();
  }

  startNavigation(sessionId: number): boolean {
    if (this.routeCoordinates.length < 2) return false;
    this.sessionId = sessionId;
    this.followingUser = true;
    this.userLocation = null;
    this.resetProgress();
    return true;
  }

  updateUserLocation(
    sessionId: number,
    coordinate: GpsReading
  ): boolean {
    if (
      this.sessionId !== sessionId ||
      !isValidGpsCoordinate(coordinate.latitude, coordinate.longitude)
    ) {
      return false;
    }

    this.userLocation = { ...coordinate };
    return true;
  }

  updateProgress(
    sessionId: number,
    routeRevision: number,
    segmentIndex: number,
    matchedPosition: GpsCoordinate,
    traveledMeters: number
  ): NavigationRouteLayers | null {
    if (
      this.sessionId !== sessionId ||
      routeRevision !== this.routeRevision ||
      segmentIndex < 0 ||
      segmentIndex >= this.routeCoordinates.length - 1 ||
      !isValidGpsCoordinate(
        matchedPosition.latitude,
        matchedPosition.longitude
      ) ||
      !Number.isFinite(traveledMeters)
    ) {
      return null;
    }

    if (this.hasProgress) {
      const regression = this.traveledMeters - traveledMeters;
      if (regression > 5) return null;
      if (regression >= 0) return this.getRouteLayers();
    }

    this.hasProgress = true;
    this.traveledMeters = traveledMeters;
    this.matchedSegmentIndex = segmentIndex;
    this.matchedPosition = { ...matchedPosition };
    return this.getRouteLayers();
  }

  stopNavigation(sessionId: number): NavigationRouteLayers | null {
    if (this.sessionId !== sessionId) return null;

    this.sessionId = null;
    this.followingUser = false;
    this.resetProgress();
    return this.getRouteLayers();
  }

  noteManualCameraMovement(): void {
    this.followingUser = false;
  }

  handleMapInteraction(
    interaction: 'mapPress' | 'marker' | 'drag' | 'zoom'
  ): boolean {
    if (this.sessionId === null) return false;
    if (interaction === 'drag' || interaction === 'zoom') {
      this.followingUser = false;
    }
    return true;
  }

  recenterOnUser(): GpsCoordinate | null {
    if (!this.userLocation) return null;
    this.followingUser = true;
    return {
      latitude: this.userLocation.latitude,
      longitude: this.userLocation.longitude,
    };
  }

  getUserLocation(): GpsCoordinate | null {
    if (!this.userLocation) return null;
    return {
      latitude: this.userLocation.latitude,
      longitude: this.userLocation.longitude,
    };
  }

  getUserLocationReading(): GpsReading | null {
    return this.userLocation ? { ...this.userLocation } : null;
  }

  getRouteRevision(): number {
    return this.routeRevision;
  }

  getDestinationId(): string | null {
    return this.destinationId;
  }

  isNavigationActive(): boolean {
    return this.sessionId !== null;
  }

  isFollowingUser(): boolean {
    return this.followingUser;
  }

  getRouteLayers(): NavigationRouteLayers {
    if (
      !this.hasProgress ||
      !this.matchedPosition ||
      this.matchedSegmentIndex < 0
    ) {
      return {
        revision: this.routeRevision,
        destinationId: this.destinationId,
        traveledCoordinates: [],
        remainingCoordinates: this.routeCoordinates.map(point => ({
          ...point,
        })),
      };
    }

    const traveledCoordinates = this.routeCoordinates
      .slice(0, this.matchedSegmentIndex + 1)
      .map(point => ({ ...point }));
    const lastTraveled =
      traveledCoordinates[traveledCoordinates.length - 1];
    if (
      !lastTraveled ||
      lastTraveled.latitude !== this.matchedPosition.latitude ||
      lastTraveled.longitude !== this.matchedPosition.longitude
    ) {
      traveledCoordinates.push({ ...this.matchedPosition });
    }

    return {
      revision: this.routeRevision,
      destinationId: this.destinationId,
      traveledCoordinates,
      remainingCoordinates: [
        { ...this.matchedPosition },
        ...this.routeCoordinates
          .slice(this.matchedSegmentIndex + 1)
          .map(point => ({ ...point })),
      ],
    };
  }

  private resetProgress(): void {
    this.hasProgress = false;
    this.traveledMeters = 0;
    this.matchedSegmentIndex = -1;
    this.matchedPosition = null;
  }
}
