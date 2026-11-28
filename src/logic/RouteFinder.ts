import type {
  GraphEdge,
  RouteFilterOptions,
  RouteResult,
  RouteSearchResponse,
  StarSectorGraph,
} from './types';

export const DEFAULT_MAX_SEARCH_STEPS = 100_000_000;

function isEdgeAllowed(edge: GraphEdge, options: RouteFilterOptions): boolean {
  if (options.maxHopDistance !== undefined) {
    const ignoreForWormhole = options.wormholesIgnoreRange ?? true;
    if (!(ignoreForWormhole && edge.type === 'wormhole')) {
      if (edge.dist > options.maxHopDistance) {
        return false;
      }
    }
  }
  return true;
}

function isStarAllowed(
  graph: StarSectorGraph,
  starId: string,
  options: RouteFilterOptions
): boolean {
  const excluded = options.excludedSecurityLevels;
  if (!excluded || excluded.size === 0) return true;
  const star = graph.starsById.get(starId);
  return Boolean(star && !excluded.has(star.security));
}

function bfsMinHops(
  graph: StarSectorGraph,
  startId: string,
  endId: string,
  options: RouteFilterOptions
): number | null {
  if (startId === endId) return 0;

  const visited = new Set<string>([startId]);
  const queue: Array<{ id: string; hops: number }> = [{ id: startId, hops: 0 }];
  let head = 0;

  while (head < queue.length) {
    const current = queue[head++];
    const neighbors = graph.adjacency.get(current.id) ?? [];

    for (const { to, edge } of neighbors) {
      if (
        visited.has(to) ||
        !isEdgeAllowed(edge, options) ||
        !isStarAllowed(graph, to, options)
      ) {
        continue;
      }
      if (to === endId) return current.hops + 1;
      visited.add(to);
      queue.push({ id: to, hops: current.hops + 1 });
    }
  }

  return null;
}

/**
 * Finds all simple jump routes between startId and endId within
 * (minHops + extraHops) jumps, guarded by route and search-step caps.
 */
export function findAllRoutes(
  graph: StarSectorGraph,
  startId: string,
  endId: string,
  options: RouteFilterOptions = {}
): RouteSearchResponse {
  if (!graph.starsById.has(startId) || !graph.starsById.has(endId)) {
    return { routes: [], minHops: null, truncated: false };
  }

  const waypoint = options.requiredWaypointId;
  if (waypoint && !graph.starsById.has(waypoint)) {
    return { routes: [], minHops: null, truncated: false };
  }
  if (
    !isStarAllowed(graph, startId, options) ||
    !isStarAllowed(graph, endId, options) ||
    (waypoint && !isStarAllowed(graph, waypoint, options))
  ) {
    return { routes: [], minHops: null, truncated: false };
  }

  if (startId === endId && (!waypoint || waypoint === startId)) {
    return {
      routes: [
        {
          starIds: [startId],
          edges: [],
          hops: 0,
          totalDistParsecs: 0,
          maxSingleHopParsecs: 0,
          hasHazard: false,
        },
      ],
      minHops: 0,
      truncated: false,
    };
  }

  let minHops: number | null;
  if (waypoint && waypoint !== startId && waypoint !== endId) {
    const firstLeg = bfsMinHops(graph, startId, waypoint, options);
    const secondLeg = bfsMinHops(graph, waypoint, endId, options);
    minHops =
      firstLeg !== null && secondLeg !== null ? firstLeg + secondLeg : null;
  } else {
    minHops = bfsMinHops(graph, startId, endId, options);
  }

  if (minHops === null) {
    return { routes: [], minHops: null, truncated: false };
  }

  const extraHops = options.extraHops ?? 2;
  const maxRoutes = options.maxRoutes ?? 50;
  const requestedSearchSteps =
    options.maxSearchSteps ?? DEFAULT_MAX_SEARCH_STEPS;
  const maxSearchSteps = Number.isFinite(requestedSearchSteps)
    ? Math.max(0, Math.floor(requestedSearchSteps))
    : DEFAULT_MAX_SEARCH_STEPS;
  const maxHops = minHops + extraHops;

  const routes: RouteResult[] = [];
  let truncated = false;
  let searchSteps = 0;

  const visited = new Set<string>([startId]);
  const pathStars: string[] = [startId];
  const pathEdges: GraphEdge[] = [];

  function dfs(currentId: string, totalDist: number, maxSingleHop: number, hasHazard: boolean) {
    if (routes.length >= maxRoutes) {
      truncated = true;
      return;
    }

    if (currentId === endId) {
      if (!waypoint || visited.has(waypoint)) {
        routes.push({
          starIds: [...pathStars],
          edges: [...pathEdges],
          hops: pathEdges.length,
          totalDistParsecs: Math.round(totalDist * 10000) / 10000,
          maxSingleHopParsecs: maxSingleHop,
          hasHazard,
        });
      }
      return;
    }

    if (pathEdges.length >= maxHops) return;

    const neighbors = graph.adjacency.get(currentId) ?? [];
    for (const { to, edge } of neighbors) {
      if (searchSteps >= maxSearchSteps) {
        truncated = true;
        return;
      }
      searchSteps++;

      if (
        visited.has(to) ||
        !isEdgeAllowed(edge, options) ||
        !isStarAllowed(graph, to, options)
      ) {
        continue;
      }

      visited.add(to);
      pathStars.push(to);
      pathEdges.push(edge);

      dfs(
        to,
        totalDist + edge.dist,
        Math.max(maxSingleHop, edge.dist),
        hasHazard || edge.type === 'hazard' || Boolean(edge.hazard)
      );

      pathEdges.pop();
      pathStars.pop();
      visited.delete(to);

      if (routes.length >= maxRoutes) {
        truncated = true;
        return;
      }
    }
  }

  dfs(startId, 0, 0, false);

  routes.sort((a, b) => {
    if (a.hops !== b.hops) return a.hops - b.hops;
    return a.totalDistParsecs - b.totalDistParsecs;
  });

  return { routes, minHops, truncated };
}

/**
 * Deduplicates corridor edges while preserving their start-to-destination direction.
 */
export function collectCorridorEdgeDirections(
  routes: RouteResult[]
): Map<string, { from: string; to: string }> {
  const directions = new Map<string, { from: string; to: string }>();
  for (const route of routes) {
    route.edges.forEach((edge, index) => {
      const from = route.starIds[index];
      const to = route.starIds[index + 1];
      if (from && to && !directions.has(edge.id)) {
        directions.set(edge.id, { from, to });
      }
    });
  }
  return directions;
}
