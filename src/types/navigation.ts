/** Shared geographic, graph, and route types used by navigation modules. */
export type GeoCoordinate = {
  latitude: number;
  longitude: number;
};

export type LocalImageCoordinate = {
  x: number;
  y: number;
};

export type SourceScreenshot = {
  id: 'standard-map' | 'satellite';
  label: string;
  status: 'supplied' | 'missing' | 'partial';
  imageSource?: string;
};

export type WalkingGraphNode = {
  id: string;
  coordinate?: GeoCoordinate;
  localCoordinate?: LocalImageCoordinate;
  sourcePixelCoordinates?: Record<string, LocalImageCoordinate>;
  type: 'walkway' | 'intersection' | 'entrance';
  associatedBuildingId?: string;
  verified: boolean;
  estimated: boolean;
  confidence: 'low' | 'medium' | 'high';
  sourceScreenshotIds: string[];
  sourcePixelCoordinate?: LocalImageCoordinate;
};

export type WalkingGraphEdge = {
  id: string;
  startNodeId: string;
  endNodeId: string;
  geometry: GeoCoordinate[];
  geometryLocalImage?: LocalImageCoordinate[];
  distanceMeters: number | null;
  pixelLength?: number;
  restricted: boolean;
  accessible: boolean;
  direction: 'bidirectional' | 'forward' | 'reverse';
  verified: boolean;
  estimated: boolean;
  confidence: 'low' | 'medium' | 'high';
  pathName?: string;
  sourceScreenshotIds: string[];
};

export type BuildingEntrance = {
  buildingId: string;
  nodeId: string;
  coordinate: GeoCoordinate;
  verified: boolean;
};

export type CampusNavigationGraph = {
  schemaVersion: number;
  status: 'empty' | 'unverified' | 'preliminary-uncalibrated' | 'verified';
  coordinateSystem: 'local-image' | 'EPSG:4326';
  calibration: {
    status: 'not-calibrated' | 'partial' | 'calibrated';
    confidence: 'low' | 'medium' | 'high';
    referencePoints: GeoCoordinate[];
  };
  sourceScreenshots: SourceScreenshot[];
  nodes: WalkingGraphNode[];
  edges: WalkingGraphEdge[];
  buildingEntrances: BuildingEntrance[];
};

export type NavigationRoute = {
  originNodeId: string;
  destinationNodeId: string;
  nodeIds: string[];
  coordinates: GeoCoordinate[];
  distanceMeters: number;
};
