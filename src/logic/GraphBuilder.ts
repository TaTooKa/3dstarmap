import type {
  AdjacencyEntry,
  CampaignLore,
  FactionInfo,
  GraphEdge,
  JumpLinesDataset,
  SectorInfo,
  SectorsDataset,
  StarNode,
  StarSectorGraph,
  StarsDataset,
} from './types';

const FALLBACK_FACTION_COLORS = [
  '#38bdf8',
  '#c084fc',
  '#fbbf24',
  '#34d399',
  '#f472b6',
  '#fb7185',
  '#a78bfa',
];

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
  loreData: CampaignLore = {},
  sectorsData?: SectorsDataset
): StarSectorGraph {
  const starsById = new Map<string, StarNode>();
  const adjacency = new Map<string, AdjacencyEntry[]>();
  const systemsLore = loreData.systems ?? {};
  const factionsConfig = loreData.factions ?? {};
  const sectorsOverrides = loreData.sectors ?? {};

  const sectors = new Map<string, SectorInfo>();
  const starSectorMap = new Map<string, SectorInfo>();
  for (const sec of sectorsData?.sectors ?? []) {
    const ov = sectorsOverrides[sec.id];
    const info: SectorInfo = {
      id: sec.id,
      name: ov?.name ?? sec.name,
      color: ov?.color ?? sec.color,
      hubId: sec.hubId,
      starCount: 0,
    };
    sectors.set(sec.id, info);
    for (const starId of sec.stars) {
      starSectorMap.set(starId, info);
    }
  }

  const factions = new Map<string, FactionInfo>();
  const starFactionFromConfig = new Map<string, string>();
  let fallbackIdx = 0;

  const ensureFaction = (name: string): FactionInfo => {
    const existing = factions.get(name);
    if (existing) return existing;
    const cfg = factionsConfig[name];
    const color =
      cfg?.color ??
      FALLBACK_FACTION_COLORS[fallbackIdx++ % FALLBACK_FACTION_COLORS.length];
    const info: FactionInfo = {
      name,
      color,
      description: cfg?.description,
      labelStarId: cfg?.labelStarId,
      starCount: 0,
    };
    factions.set(name, info);
    return info;
  };

  for (const [factionName, cfg] of Object.entries(factionsConfig)) {
    ensureFaction(factionName);
    for (const starId of cfg.stars ?? []) {
      starFactionFromConfig.set(starId, factionName);
    }
  }

  for (const star of starsData.stars) {
    const lore = systemsLore[star.id];
    const factionName = lore?.faction ?? starFactionFromConfig.get(star.id);
    let factionColor: string | undefined;

    if (factionName) {
      const info = ensureFaction(factionName);
      info.starCount += 1;
      factionColor = info.color;
    }

    const sectorInfo = starSectorMap.get(star.id);
    if (sectorInfo) {
      sectorInfo.starCount += 1;
    }

    const node: StarNode = {
      ...star,
      displayName: lore?.displayName?.trim() || star.name,
      lore,
      faction: factionName,
      factionColor,
      security: lore?.security ?? (factionName ? 'LoSec' : '0Sec'),
      sectorId: sectorInfo?.id,
      sectorName: sectorInfo?.name,
      sectorColor: sectorInfo?.color,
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

  return { starsById, edges, adjacency, factions, sectors };
}
