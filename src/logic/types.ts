export const PARSECS_TO_LY = 3.26156;

export type JumpType =
  | 'standard'
  | 'patrolled'
  | 'wormhole'
  | 'hazard'
  | 'uncharted';

export interface StarRecord {
  id: string;
  name: string;
  x: number;
  y: number;
  z: number;
  spect: string;
  mag: number | null;
}

export interface StarsDataset {
  meta: {
    radiusParsecs: number;
    unit: string;
    source?: string;
    starCount: number;
  };
  stars: StarRecord[];
}

export interface RawJumpEdge {
  from: string;
  to: string;
  dist: number;
}

export interface JumpLinesDataset {
  meta: {
    algorithm: string;
    gabrielRatio?: number;
    unit: string;
    edgeCount: number;
  };
  edges: RawJumpEdge[];
}

export interface SystemLore {
  displayName?: string;
  faction?: string;
  security?: SecurityLevel;
  techLevel?: string;
  planets?: string[];
  notes?: string;
}

export type SecurityLevel = 'HiSec' | 'LoSec' | '0Sec';
export type CloudDensity = 'off' | 'low' | 'med' | 'high';
export type MapLabelSize = 'off' | 'small' | 'medium' | 'large';

export const SECURITY_COLORS: Record<SecurityLevel, string> = {
  HiSec: '#22c55e',
  LoSec: '#eab308',
  '0Sec': '#ef4444',
};

export interface FactionConfig {
  color: string;
  description?: string;
  stars?: string[];
}

export interface FactionInfo {
  name: string;
  color: string;
  description?: string;
  starCount: number;
}

export interface SectorRecord {
  id: string;
  name: string;
  color: string;
  hubId?: string;
  stars: string[];
}

export interface SectorsDataset {
  meta: {
    algorithm: string;
    sectorCount: number;
    unit: string;
  };
  sectors: SectorRecord[];
}

export interface SectorInfo {
  id: string;
  name: string;
  color: string;
  hubId?: string;
  starCount: number;
}

export interface SectorOverride {
  name?: string;
  color?: string;
}

export interface JumpOverrideAdd {
  from: string;
  to: string;
  type?: JumpType;
  label?: string;
  hazard?: string;
  dist?: number;
}

export interface JumpOverrideModify {
  from: string;
  to: string;
  type?: JumpType;
  label?: string;
  hazard?: string;
}

export interface CampaignLore {
  factions?: Record<string, FactionConfig>;
  sectors?: Record<string, SectorOverride>;
  systems?: Record<string, SystemLore>;
  jumpOverrides?: {
    remove?: [string, string][];
    add?: JumpOverrideAdd[];
    modify?: JumpOverrideModify[];
  };
}

export interface StarNode extends StarRecord {
  displayName: string;
  lore?: SystemLore;
  faction?: string;
  factionColor?: string;
  security: SecurityLevel;
  sectorId?: string;
  sectorName?: string;
  sectorColor?: string;
}

export interface GraphEdge {
  id: string;
  from: string;
  to: string;
  dist: number;
  type: JumpType;
  label?: string;
  hazard?: string;
}

export interface AdjacencyEntry {
  to: string;
  edge: GraphEdge;
}

export interface StarSectorGraph {
  starsById: Map<string, StarNode>;
  edges: GraphEdge[];
  adjacency: Map<string, AdjacencyEntry[]>;
  factions: Map<string, FactionInfo>;
  sectors: Map<string, SectorInfo>;
}

export interface RouteFilterOptions {
  extraHops?: number;
  maxRoutes?: number;
  maxSearchSteps?: number;
  maxHopDistance?: number;
  wormholesIgnoreRange?: boolean;
  excludedSecurityLevels?: Set<SecurityLevel>;
  requiredWaypointId?: string;
}

export interface RouteResult {
  starIds: string[];
  edges: GraphEdge[];
  hops: number;
  totalDistParsecs: number;
  maxSingleHopParsecs: number;
  hasHazard: boolean;
}

export interface RouteSearchResponse {
  routes: RouteResult[];
  minHops: number | null;
  truncated: boolean;
}
