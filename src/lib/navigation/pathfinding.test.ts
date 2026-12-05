/** Tests graph loading and local A* route behavior against representative inputs. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import {
  findAStarRoute,
  RouteNotFoundError,
  type CampusGraph,
} from './pathfinding.ts';

const graph = JSON.parse(
  readFileSync(
    new URL(
      '../../../assets/navigation/test_graph.json',
      import.meta.url
    ),
    'utf8'
  )
) as CampusGraph;

test('finds a connected route', () => {
  const route = findAStarRoute(graph, 'A', 'D');
  assert.deepEqual(route.nodeIds, ['A', 'D']);
  assert.equal(route.distanceMeters, 45);
});

test('avoids restricted edges', () => {
  const route = findAStarRoute(graph, 'A', 'C');
  assert.equal(route.nodeIds.includes('B'), false);
  assert.deepEqual(route.nodeIds, ['A', 'D', 'C']);
});

test('finds an accessible alternative', () => {
  const route = findAStarRoute(
    graph,
    'A',
    'C',
    { accessibleOnly: true }
  );
  assert.deepEqual(route.nodeIds, ['A', 'D', 'C']);
});

test('rejects disconnected destinations', () => {
  const disconnected = {
    ...graph,
    nodes: [
      ...graph.nodes,
      {
        id: 'X',
        latitude: 8.486,
        longitude: 124.657,
        nodeType: 'walkway',
        associatedBuildingId: null,
        verified: true,
      },
    ],
  };

  assert.throws(
    () => findAStarRoute(disconnected, 'A', 'X'),
    RouteNotFoundError
  );
});
