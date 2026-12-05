/** Adapts the bundled campus graph to the local A* route finder. */
import campusGraphJson from '../../../assets/navigation/campus_graph.json';
import {
  findAStarRoute,
  type AStarOptions,
  type AStarRoute,
  type CampusGraph,
  RouteNotFoundError,
} from './pathfinding';

export { RouteNotFoundError };

export const campusGraph = campusGraphJson as CampusGraph;

export type LocalWalkingRoute = AStarRoute & {
  graphStatus: string;
};

export function findLocalWalkingRoute(
  originId: string,
  destinationId: string,
  options: AStarOptions = {}
): LocalWalkingRoute {
  const route = findAStarRoute(
    campusGraph,
    originId,
    destinationId,
    options
  );

  return {
    ...route,
    graphStatus: campusGraph.graphStatus,
  };
}
