import { describe, expect, it } from 'vitest';
import { buildSectorGraph, normalizeEdgeKey } from './GraphBuilder';
import type {
  CampaignLore,
  JumpLinesDataset,
  SectorsDataset,
  StarsDataset,
} from './types';

const sampleStars: StarsDataset = {
  meta: { radiusParsecs: 10, unit: 'parsecs', starCount: 4 },
  stars: [
    { id: '0', name: 'Sol', x: 0, y: 0, z: 0, spect: 'G2V', mag: -26.7 },
    { id: '1', name: 'Alpha', x: 1, y: 0, z: 0, spect: 'K1V', mag: 1.2 },
    { id: '2', name: 'Beta', x: 1, y: 2, z: 2, spect: 'M2V', mag: 8.5 },
    { id: '3', name: 'Gamma', x: 3, y: 4, z: 0, spect: 'A0V', mag: 0.5 },
  ],
};

const sampleJumps: JumpLinesDataset = {
  meta: { algorithm: 'mst+gabriel', unit: 'parsecs', edgeCount: 3 },
  edges: [
    { from: '0', to: '1', dist: 1 },
    { from: '1', to: '2', dist: 2.8284 },
    { from: '2', to: '3', dist: 3.4641 },
  ],
};

describe('GraphBuilder', () => {
  it('normalizes edge keys symmetrically', () => {
    expect(normalizeEdgeKey('10', '2')).toBe('10::2');
    expect(normalizeEdgeKey('2', '10')).toBe('10::2');
  });

  it('merges stars, jump lines, and campaign lore overrides', () => {
    const lore: CampaignLore = {
      factions: {
        Directorate: { color: '#38bdf8', labelStarId: '0' },
      },
      systems: {
        '0': { displayName: 'Terra (Sol)', faction: 'Directorate' },
      },
      jumpOverrides: {
        remove: [['2', '1']], // reversed order should still match 1::2
        modify: [
          { from: '1', to: '0', type: 'patrolled', label: 'Core Lane' },
        ],
        add: [
          {
            from: '0',
            to: '3',
            type: 'wormhole',
            label: 'Gamma Gate',
            hazard: 'Unstable',
          },
        ],
      },
    };

    const graph = buildSectorGraph(sampleStars, sampleJumps, lore);

    expect(graph.starsById.get('0')?.displayName).toBe('Terra (Sol)');
    expect(graph.starsById.get('1')?.displayName).toBe('Alpha');
    expect(graph.factions.get('Directorate')?.labelStarId).toBe('0');

    // Edge 1::2 was removed, 0::3 was added -> 3 total edges
    expect(graph.edges).toHaveLength(3);
    expect(
      graph.edges.find((e) => e.id === normalizeEdgeKey('1', '2'))
    ).toBeUndefined();

    const patrolled = graph.edges.find(
      (e) => e.id === normalizeEdgeKey('0', '1')
    );
    expect(patrolled?.type).toBe('patrolled');
    expect(patrolled?.label).toBe('Core Lane');

    const wormhole = graph.edges.find(
      (e) => e.id === normalizeEdgeKey('0', '3')
    );
    expect(wormhole?.type).toBe('wormhole');
    expect(wormhole?.dist).toBe(5); // sqrt(3^2 + 4^2) = 5

    // Undirected adjacency check
    expect(graph.adjacency.get('0')?.map((n) => n.to).sort()).toEqual([
      '1',
      '3',
    ]);
    expect(graph.adjacency.get('3')?.map((n) => n.to).sort()).toEqual([
      '0',
      '2',
    ]);
  });

  it('resolves faction sectors from both factions.stars and systems.faction', () => {
    const lore: CampaignLore = {
      factions: {
        'Terran Directorate': {
          color: '#38bdf8',
          stars: ['0', '1'],
        },
      },
      systems: {
        '2': { faction: 'Free Traders' },
      },
    };

    const graph = buildSectorGraph(sampleStars, sampleJumps, lore);

    expect(graph.starsById.get('0')?.faction).toBe('Terran Directorate');
    expect(graph.starsById.get('0')?.factionColor).toBe('#38bdf8');
    expect(graph.starsById.get('1')?.faction).toBe('Terran Directorate');
    expect(graph.starsById.get('2')?.faction).toBe('Free Traders');
    expect(graph.starsById.get('2')?.factionColor).toBeTruthy();
    expect(graph.starsById.get('3')?.faction).toBeUndefined();

    expect(graph.factions.get('Terran Directorate')?.starCount).toBe(2);
    expect(graph.factions.get('Free Traders')?.starCount).toBe(1);
  });

  it('defaults security by faction membership and honors system overrides', () => {
    const lore: CampaignLore = {
      factions: {
        Directorate: { color: '#38bdf8', stars: ['0', '1'] },
      },
      systems: {
        '0': { security: 'HiSec' },
        '2': { security: 'LoSec' },
      },
    };

    const graph = buildSectorGraph(sampleStars, sampleJumps, lore);

    expect(graph.starsById.get('0')?.security).toBe('HiSec');
    expect(graph.starsById.get('1')?.security).toBe('LoSec');
    expect(graph.starsById.get('2')?.security).toBe('LoSec');
    expect(graph.starsById.get('3')?.security).toBe('0Sec');
  });

  it('resolves regional sectors and applies lore sector overrides', () => {
    const sectorsData: SectorsDataset = {
      meta: { algorithm: 'test', sectorCount: 2, unit: 'parsecs' },
      sectors: [
        { id: 'sector-0', name: 'Sol Sector', color: '#38bdf8', stars: ['0', '1'] },
        { id: 'sector-1', name: 'Beta Sector', color: '#fbbf24', stars: ['2', '3'] },
      ],
    };
    const lore: CampaignLore = {
      sectors: {
        'sector-0': { name: 'Core Sector', color: '#2dd4bf' },
      },
    };

    const graph = buildSectorGraph(sampleStars, sampleJumps, lore, sectorsData);

    expect(graph.starsById.get('0')?.sectorName).toBe('Core Sector');
    expect(graph.starsById.get('0')?.sectorColor).toBe('#2dd4bf');
    expect(graph.starsById.get('2')?.sectorName).toBe('Beta Sector');
    expect(graph.sectors.get('sector-0')?.starCount).toBe(2);
    expect(graph.sectors.get('sector-1')?.starCount).toBe(2);
  });
});
