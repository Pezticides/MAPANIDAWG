/** Restricts verified route eligibility to campus buildings approved on site. */
import { isValidGpsCoordinate } from '../../lib/navigation/gpsFilter.ts';

// Explicit allowlist only. Empty until pedestrian entrances and
// connections to verified walkway nodes have been reviewed on site.
export const VERIFIED_NAVIGATION_BUILDING_IDS: readonly string[] = [];

const verifiedBuildingIds = new Set(
  VERIFIED_NAVIGATION_BUILDING_IDS
);

export type NavigationEligibilityMode =
  | 'VERIFIED'
  | 'APPROXIMATE'
  | 'UNAVAILABLE';

export type NavigationEligibility = {
  mode: NavigationEligibilityMode;
  canNavigate: boolean;
};

export function getNavigationEligibility(
  buildingId: string,
  coordinates: { latitude: number; longitude: number },
  approvedBuildingIds: readonly string[] = VERIFIED_NAVIGATION_BUILDING_IDS
): NavigationEligibility {
  if (
    !isValidGpsCoordinate(
      coordinates.latitude,
      coordinates.longitude
    )
  ) {
    return { mode: 'UNAVAILABLE', canNavigate: false };
  }

  if (approvedBuildingIds.includes(String(buildingId))) {
    return { mode: 'VERIFIED', canNavigate: true };
  }

  return { mode: 'APPROXIMATE', canNavigate: true };
}

export function isBuildingApprovedForNavigation(
  buildingId: string
): boolean {
  return verifiedBuildingIds.has(String(buildingId));
}
