import type {
  AdjacencyEntry,
  CampaignLore,
  GraphEdge,
  JumpLinesDataset,
  StarNode,
  StarSectorGraph,
  StarsDataset,
} from './types';

export function normalizeEdgeKey(idA: string, idB: string): string {
  return idA < idB ? `${idA}::${idB}` : `${idB}::${idA}`;
}

function roundDist(n: number, decimals = 4): number {
  const factor = 10 ** decimals;
  return Math.round(n * factor) / factor;
}

/**
 * Merges astronomical star catalog, procedural jump lines, and hand-edited
 * campaign lore/overrides into an undirected sector graph.
 */
export function buildSectorGraph(
  starsData: StarsDataset,
  jumpLinesData: JumpLinesDataset,
  loreData: CampaignLore = {}
): StarSectorGraph {
  const starsById = new Map<string, StarNode>();
  const adjacency = new Map<string, AdjacencyEntry[]>();
  const systemsLore = loreData.systems ?? {};

  for (const star of starsData.stars) {
    const lore = systemsLore[star.id];
    const node: StarNode = {
      ...star,
      displayName: lore?.displayName?.trim() || star.name,
      lore,
    };
    starsById.set(star.id, node);
    adjacency.set(star.id, []);
  }

  const overrides = loreData.jumpOverrides ?? {};
  const removedKeys = new Set<string>(
    (overrides.remove ?? []).map(([a, b]) => normalizeEdgeKey(a, b))
  );

  const edgeMap = new Map<string, GraphEdge>();

  for (const raw of jumpLinesData.edges) {
    if (!starsById.has(raw.from) || !starsById.has(raw.to)) continue;
    const key = normalizeEdgeKey(raw.from, raw.to);
    if (removedKeys.has(key)) continue;

    edgeMap.set(key, {
      id: key,
      from: raw.from,
      to: raw.to,
      dist: raw.dist,
      type: 'standard',
    });
  }

  for (const mod of overrides.modify ?? []) {
    const key = normalizeEdgeKey(mod.from, mod.to);
    const existing = edgeMap.get(key);
    if (!existing) continue;

    if (mod.type !== undefined) existing.type = mod.type;
    if (mod.label !== undefined) existing.label = mod.label;
    if (mod.hazard !== undefined) existing.hazard = mod.hazard;
  }

  for (const added of overrides.add ?? []) {
    const starA = starsById.get(added.from);
    const starB = starsById.get(added.to);
    if (!starA || !starB || added.from === added.to) continue;

    const key = normalizeEdgeKey(added.from, added.to);
    const dist =
      added.dist ??
      roundDist(
        Math.hypot(starA.x - starB.x, starA.y - starB.y, starA.z - starB.z)
      );

    edgeMap.set(key, {
      id: key,
      from: added.from,
      to: added.to,
      dist,
      type: added.type ?? 'standard',
      label: added.label,
      hazard: added.hazard,
    });
  }

  const edges = Array.from(edgeMap.values());
  for (const edge of edges) {
    adjacency.get(edge.from)!.push({ to: edge.to, edge });
    adjacency.get(edge.to)!.push({ to: edge.from, edge });
  }

  return { starsById, edges, adjacency };
}
