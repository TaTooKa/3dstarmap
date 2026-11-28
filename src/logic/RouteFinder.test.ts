import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildSectorGraph } from './GraphBuilder';
import { collectCorridorEdgeDirections, findAllRoutes } from './RouteFinder';
import type { CampaignLore, JumpLinesDataset, StarsDataset } from './types';

function makeTestGraph(lore: CampaignLore = {}) {
  const stars: StarsDataset = {
    meta: { radiusParsecs: 10, unit: 'parsecs', starCount: 5 },
    stars: [
      { id: 'A', name: 'A', x: 0, y: 0, z: 0, spect: 'G2V', mag: 0 },
      { id: 'B', name: 'B', x: 1, y: 0, z: 0, spect: 'G2V', mag: 1 },
      { id: 'C', name: 'C', x: 2, y: 0, z: 0, spect: 'G2V', mag: 1 },
      { id: 'D', name: 'D', x: 1, y: 2, z: 0, spect: 'K1V', mag: 2 },
      { id: 'E', name: 'E', x: 5, y: 5, z: 0, spect: 'M1V', mag: 5 },
    ],
  };

  const jumps: JumpLinesDataset = {
    meta: { algorithm: 'mst+gabriel', unit: 'parsecs', edgeCount: 4 },
    edges: [
      { from: 'A', to: 'B', dist: 1 },
      { from: 'C', to: 'B', dist: 1 },
      { from: 'A', to: 'D', dist: 2.2361 },
      { from: 'D', to: 'C', dist: 2.2361 },
    ],
  };

  return buildSectorGraph(stars, jumps, lore);
}

describe('RouteFinder', () => {
  it('finds all simple routes within hop ceiling sorted by hops then distance', () => {
    const graph = makeTestGraph({
      jumpOverrides: {
        add: [{ from: 'A', to: 'C', dist: 2, type: 'standard' }],
      },
    });

    const res = findAllRoutes(graph, 'A', 'C', { extraHops: 2 });
    expect(res.minHops).toBe(1);
    expect(res.truncated).toBe(false);
    expect(res.routes.map((r) => r.starIds)).toEqual([
      ['A', 'C'],
      ['A', 'B', 'C'],
      ['A', 'D', 'C'],
    ]);

    const corridor = collectCorridorEdgeDirections(res.routes);
    expect(corridor.size).toBe(5);
    expect(corridor.get('B::C')).toEqual({ from: 'B', to: 'C' });
  });

  it('returns empty routes and null minHops when destination is unreachable', () => {
    const graph = makeTestGraph();
    const res = findAllRoutes(graph, 'A', 'E');
    expect(res.minHops).toBeNull();
    expect(res.routes).toEqual([]);
  });

  it('allows hazardous edges in routes', () => {
    const graph = makeTestGraph({
      jumpOverrides: {
        modify: [{ from: 'A', to: 'B', type: 'hazard', hazard: 'Solar storm' }],
      },
    });

    const res = findAllRoutes(graph, 'A', 'C');
    const hazardousRoute = res.routes.find((route) =>
      route.starIds.includes('B')
    );
    expect(hazardousRoute?.hasHazard).toBe(true);
    expect(hazardousRoute?.starIds).toEqual(['A', 'B', 'C']);
  });

  it('excludes systems with selected security levels', () => {
    const graph = makeTestGraph({
      systems: {
        A: { security: 'HiSec' },
        B: { security: 'LoSec' },
        C: { security: 'HiSec' },
        D: { security: '0Sec' },
      },
    });

    const withoutLowSecurity = findAllRoutes(graph, 'A', 'C', {
      excludedSecurityLevels: new Set(['LoSec']),
    });
    expect(withoutLowSecurity.routes.map((route) => route.starIds)).toEqual([
      ['A', 'D', 'C'],
    ]);

    const withoutNullSecurity = findAllRoutes(graph, 'A', 'C', {
      excludedSecurityLevels: new Set(['0Sec']),
    });
    expect(withoutNullSecurity.routes.map((route) => route.starIds)).toEqual([
      ['A', 'B', 'C'],
    ]);

    const withoutHighSecurity = findAllRoutes(graph, 'A', 'C', {
      excludedSecurityLevels: new Set(['HiSec']),
    });
    expect(withoutHighSecurity.minHops).toBeNull();
  });

  it('respects maxHopDistance while allowing wormholes by default', () => {
    const graph = makeTestGraph({
      jumpOverrides: {
        add: [{ from: 'A', to: 'E', type: 'wormhole', dist: 7.0711 }],
      },
    });

    const viaWormhole = findAllRoutes(graph, 'A', 'E', { maxHopDistance: 1.5 });
    expect(viaWormhole.routes).toHaveLength(1);
    expect(viaWormhole.routes[0].starIds).toEqual(['A', 'E']);

    const strictRange = findAllRoutes(graph, 'A', 'E', {
      maxHopDistance: 1.5,
      wormholesIgnoreRange: false,
    });
    expect(strictRange.routes).toHaveLength(0);
  });

  it('enforces requiredWaypointId', () => {
    const graph = makeTestGraph();
    const res = findAllRoutes(graph, 'A', 'C', {
      requiredWaypointId: 'D',
      extraHops: 1,
    });
    expect(res.routes).toHaveLength(1);
    expect(res.routes[0].starIds).toEqual(['A', 'D', 'C']);
  });

  it('caps results at maxRoutes and marks truncated', () => {
    const graph = makeTestGraph();
    const res = findAllRoutes(graph, 'A', 'C', { maxRoutes: 1 });
    expect(res.routes).toHaveLength(1);
    expect(res.truncated).toBe(true);
  });

  it('stops route enumeration at the search-step limit', () => {
    const graph = makeTestGraph();
    const res = findAllRoutes(graph, 'A', 'C', { maxSearchSteps: 1 });
    expect(res.routes).toEqual([]);
    expect(res.minHops).toBe(2);
    expect(res.truncated).toBe(true);
  });

  it('loads and routes across the generated sector dataset', () => {
    const dataDir = path.resolve(process.cwd(), 'public/data');
    const starsData = JSON.parse(
      fs.readFileSync(path.join(dataDir, 'stars.json'), 'utf8')
    ) as StarsDataset;
    const jumpsData = JSON.parse(
      fs.readFileSync(path.join(dataDir, 'jump-lines.json'), 'utf8')
    ) as JumpLinesDataset;
    const loreData = JSON.parse(
      fs.readFileSync(path.join(dataDir, 'campaign-lore.json'), 'utf8')
    ) as CampaignLore;

    const graph = buildSectorGraph(starsData, jumpsData, loreData);
    // Sol ("0") to Sirius ("32263") should have a 1-hop wormhole route plus longer paths
    const res = findAllRoutes(graph, '0', '32263', {
      extraHops: 2,
      maxRoutes: 25,
    });

    expect(res.minHops).toBe(1);
    expect(res.routes.length).toBeGreaterThan(0);
    expect(res.routes[0].edges[0].type).toBe('wormhole');
  });
});
