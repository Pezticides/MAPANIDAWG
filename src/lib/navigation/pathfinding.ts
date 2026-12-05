/** Implements graph-based A* pathfinding for optional local route calculations. */
export type GraphCoordinate = [number, number];

export type GraphNode = {
  id: string;
  latitude: number;
  longitude: number;
  nodeType: string;
  associatedBuildingId: string | null;
  verified: boolean;
};

export type GraphEdge = {
  id: string;
  startNodeId: string;
  endNodeId: string;
  geometry: GraphCoordinate[];
  lengthMeters: number;
  restrictions: {
    restricted: boolean;
    accessible: boolean;
    direction: 'bidirectional' | 'forward' | 'reverse';
  };
  verified: boolean;
};

export type CampusGraph = {
  schemaVersion: number;
  graphStatus: string;
  coordinateSystem: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
};

export type AStarOptions = {
  avoidRestricted?: boolean;
  accessibleOnly?: boolean;
};

export type AStarRoute = {
  nodeIds: string[];
  coordinates: { latitude: number; longitude: number }[];
  distanceMeters: number;
};

export class RouteNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RouteNotFoundError';
  }
}

const EARTH_RADIUS_METERS = 6_371_008.8;

export function haversineMeters(
  latitudeA: number,
  longitudeA: number,
  latitudeB: number,
  longitudeB: number
): number {
  const toRadians = (value: number) => (value * Math.PI) / 180;
  const lat1 = toRadians(latitudeA);
  const lat2 = toRadians(latitudeB);
  const deltaLat = toRadians(latitudeB - latitudeA);
  const deltaLon = toRadians(longitudeB - longitudeA);

  const value =
    Math.sin(deltaLat / 2) ** 2 +
    Math.cos(lat1) *
      Math.cos(lat2) *
      Math.sin(deltaLon / 2) ** 2;

  return (
    EARTH_RADIUS_METERS *
    2 *
    Math.atan2(Math.sqrt(value), Math.sqrt(1 - value))
  );
}

function isEdgeAllowed(
  edge: GraphEdge,
  options: Required<AStarOptions>
): boolean {
  if (options.avoidRestricted && edge.restrictions.restricted) {
    return false;
  }
  if (options.accessibleOnly && !edge.restrictions.accessible) {
    return false;
  }
  return true;
}

export function findAStarRoute(
  graph: CampusGraph,
  originId: string,
  destinationId: string,
  options: AStarOptions = {}
): AStarRoute {
  const normalizedOptions: Required<AStarOptions> = {
    avoidRestricted: options.avoidRestricted ?? true,
    accessibleOnly: options.accessibleOnly ?? false,
  };

  const nodes = new Map(graph.nodes.map(node => [node.id, node]));
  if (!nodes.has(originId)) {
    throw new RouteNotFoundError(`Unknown origin node: ${originId}`);
  }
  if (!nodes.has(destinationId)) {
    throw new RouteNotFoundError(
      `Unknown destination node: ${destinationId}`
    );
  }

  if (originId === destinationId) {
    const node = nodes.get(originId);
    if (!node) {
      throw new RouteNotFoundError(`Unknown origin node: ${originId}`);
    }
    return {
      nodeIds: [originId],
      coordinates: [
        { latitude: node.latitude, longitude: node.longitude },
      ],
      distanceMeters: 0,
    };
  }

  const adjacency = new Map<
    string,
    { nodeId: string; lengthMeters: number }[]
  >();

  for (const node of graph.nodes) {
    adjacency.set(node.id, []);
  }

  for (const edge of graph.edges) {
    if (!nodes.has(edge.startNodeId) || !nodes.has(edge.endNodeId)) {
      continue;
    }
    if (!isEdgeAllowed(edge, normalizedOptions)) continue;

    const direction = edge.restrictions.direction;
    if (direction === 'bidirectional' || direction === 'forward') {
      adjacency.get(edge.startNodeId)?.push({
        nodeId: edge.endNodeId,
        lengthMeters: edge.lengthMeters,
      });
    }
    if (direction === 'bidirectional' || direction === 'reverse') {
      adjacency.get(edge.endNodeId)?.push({
        nodeId: edge.startNodeId,
        lengthMeters: edge.lengthMeters,
      });
    }
  }

  const destination = nodes.get(destinationId);
  if (!destination) {
    throw new RouteNotFoundError(
      `Unknown destination node: ${destinationId}`
    );
  }

  const heuristic = (nodeId: string): number => {
    const node = nodes.get(nodeId);
    if (!node) return Infinity;
    return haversineMeters(
      node.latitude,
      node.longitude,
      destination.latitude,
      destination.longitude
    );
  };

  type QueueEntry = {
    estimate: number;
    distance: number;
    nodeId: string;
  };

  const queue: QueueEntry[] = [
    {
      estimate: heuristic(originId),
      distance: 0,
      nodeId: originId,
    },
  ];
  const bestDistance = new Map<string, number>([[originId, 0]]);
  const previous = new Map<string, string>();

  while (queue.length > 0) {
    queue.sort((a, b) => a.estimate - b.estimate);
    const current = queue.shift();
    if (!current) break;
    if (
      current.distance !== bestDistance.get(current.nodeId)
    ) {
      continue;
    }
    if (current.nodeId === destinationId) break;

    for (const neighbor of adjacency.get(current.nodeId) ?? []) {
      const candidate =
        current.distance + neighbor.lengthMeters;
      if (candidate >= (bestDistance.get(neighbor.nodeId) ?? Infinity)) {
        continue;
      }

      bestDistance.set(neighbor.nodeId, candidate);
      previous.set(neighbor.nodeId, current.nodeId);
      queue.push({
        estimate: candidate + heuristic(neighbor.nodeId),
        distance: candidate,
        nodeId: neighbor.nodeId,
      });
    }
  }

  if (!bestDistance.has(destinationId)) {
    throw new RouteNotFoundError(
      `No walking route connects ${originId} to ${destinationId}`
    );
  }

  const nodeIds: string[] = [];
  let cursor = destinationId;
  while (true) {
    nodeIds.push(cursor);
    if (cursor === originId) break;
    const parent = previous.get(cursor);
    if (!parent) {
      throw new RouteNotFoundError(
        `No walking route connects ${originId} to ${destinationId}`
      );
    }
    cursor = parent;
  }
  nodeIds.reverse();

  return {
    nodeIds,
    coordinates: nodeIds.map(nodeId => {
      const node = nodes.get(nodeId);
      if (!node) {
        throw new RouteNotFoundError(`Unknown route node: ${nodeId}`);
      }
      return {
        latitude: node.latitude,
        longitude: node.longitude,
      };
    }),
    distanceMeters: Number(
      (bestDistance.get(destinationId) ?? 0).toFixed(3)
    ),
  };
}
