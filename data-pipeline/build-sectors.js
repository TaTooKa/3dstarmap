import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STARS_FILE = path.resolve(__dirname, '../public/data/stars.json');
const JUMPS_FILE = path.resolve(__dirname, '../public/data/jump-lines.json');
const OUT_FILE = path.resolve(__dirname, '../public/data/sectors.json');

const countArg = process.argv.find((a) => a.startsWith('--count='));
const TARGET_SECTORS = countArg ? Number(countArg.split('=')[1]) : 45;

const SECTOR_PALETTE = [
  '#38bdf8',
  '#fc84ec',
  '#fbbf24',
  '#f33e59',
  '#818cf8',
  '#fb783c',
];

function distSq(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return dx * dx + dy * dy + dz * dz;
}

class MinHeap {
  constructor() {
    this.items = [];
  }
  push(item) {
    this.items.push(item);
    let i = this.items.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.items[p].dist <= this.items[i].dist) break;
      [this.items[p], this.items[i]] = [this.items[i], this.items[p]];
      i = p;
    }
  }
  pop() {
    const top = this.items[0];
    const last = this.items.pop();
    if (this.items.length > 0) {
      this.items[0] = last;
      let i = 0;
      const n = this.items.length;
      while (true) {
        let best = i;
        const l = i * 2 + 1;
        const r = i * 2 + 2;
        if (l < n && this.items[l].dist < this.items[best].dist) best = l;
        if (r < n && this.items[r].dist < this.items[best].dist) best = r;
        if (best === i) break;
        [this.items[i], this.items[best]] = [this.items[best], this.items[i]];
        i = best;
      }
    }
    return top;
  }
  get size() {
    return this.items.length;
  }
}

function selectSeedsFarthestPoint(stars, count) {
  const n = stars.length;
  const k = Math.min(count, n);
  const seeds = [];
  const minD2 = new Float64Array(n).fill(Infinity);

  // Start at Sol ("0") if present, otherwise index 0
  const solIdx = stars.findIndex((s) => s.id === '0');
  let nextSeed = solIdx >= 0 ? solIdx : 0;

  for (let s = 0; s < k; s++) {
    seeds.push(nextSeed);
    const seedStar = stars[nextSeed];
    let farthestIdx = 0;
    let farthestD2 = -1;

    for (let i = 0; i < n; i++) {
      const d2 = distSq(seedStar, stars[i]);
      if (d2 < minD2[i]) minD2[i] = d2;
      if (minD2[i] > farthestD2) {
        farthestD2 = minD2[i];
        farthestIdx = i;
      }
    }
    nextSeed = farthestIdx;
  }

  return seeds;
}

function assignSpatiallyBalancedColors(seeds, stars) {
  const colorIdx = new Int32Array(seeds.length).fill(-1);
  const colorCounts = new Array(SECTOR_PALETTE.length).fill(0);

  for (let sectorIdx = 0; sectorIdx < seeds.length; sectorIdx++) {
    const minCount = Math.min(...colorCounts);
    const star = stars[seeds[sectorIdx]];
    let bestColor = -1;
    let bestDistance = -1;

    for (let color = 0; color < SECTOR_PALETTE.length; color++) {
      if (colorCounts[color] !== minCount) continue;

      let nearestSameColor = Infinity;
      for (let previous = 0; previous < sectorIdx; previous++) {
        if (colorIdx[previous] !== color) continue;
        const previousStar = stars[seeds[previous]];
        nearestSameColor = Math.min(
          nearestSameColor,
          distSq(star, previousStar)
        );
      }

      if (nearestSameColor > bestDistance) {
        bestColor = color;
        bestDistance = nearestSameColor;
      }
    }

    colorIdx[sectorIdx] = bestColor;
    colorCounts[bestColor]++;
  }

  return colorIdx;
}

function main() {
  if (!fs.existsSync(STARS_FILE) || !fs.existsSync(JUMPS_FILE)) {
    throw new Error('Missing stars.json or jump-lines.json. Run build-stars & build-jumps first.');
  }

  const { stars } = JSON.parse(fs.readFileSync(STARS_FILE, 'utf8'));
  const { edges } = JSON.parse(fs.readFileSync(JUMPS_FILE, 'utf8'));

  const indexById = new Map(stars.map((s, i) => [s.id, i]));
  const adj = Array.from({ length: stars.length }, () => []);
  for (const e of edges) {
    const u = indexById.get(e.from);
    const v = indexById.get(e.to);
    if (u === undefined || v === undefined) continue;
    adj[u].push({ to: v, dist: e.dist });
    adj[v].push({ to: u, dist: e.dist });
  }

  const seeds = selectSeedsFarthestPoint(stars, TARGET_SECTORS);
  const colorIdx = assignSpatiallyBalancedColors(seeds, stars);
  const owner = new Int32Array(stars.length).fill(-1);
  const bestDist = new Float64Array(stars.length).fill(Infinity);
  const heap = new MinHeap();

  seeds.forEach((starIdx, sectorIdx) => {
    owner[starIdx] = sectorIdx;
    bestDist[starIdx] = 0;
    heap.push({ starIdx, sectorIdx, dist: 0 });
  });

  // Multi-source Dijkstra along jump lines so every sector is connected
  while (heap.size > 0) {
    const { starIdx, sectorIdx, dist } = heap.pop();
    if (dist > bestDist[starIdx]) continue;
    if (owner[starIdx] !== sectorIdx) continue;

    for (const { to, dist: w } of adj[starIdx]) {
      const nextDist = dist + w;
      if (nextDist < bestDist[to]) {
        bestDist[to] = nextDist;
        owner[to] = sectorIdx;
        heap.push({ starIdx: to, sectorIdx, dist: nextDist });
      }
    }
  }

  // Group stars per sector
  const sectorStars = Array.from({ length: seeds.length }, () => []);
  for (let i = 0; i < stars.length; i++) {
    const sec = owner[i];
    if (sec >= 0) sectorStars[sec].push(stars[i]);
  }

  const sectors = sectorStars.map((members, sIdx) => {
    // Pick hub: Sol if present, otherwise brightest star (lowest mag)
    const hub =
      members.find((m) => m.id === '0') ??
      [...members].sort((a, b) => (a.mag ?? 99) - (b.mag ?? 99))[0];
    return {
      id: `sector-${sIdx}`,
      name: `${hub.name} Sector`,
      color: SECTOR_PALETTE[colorIdx[sIdx]],
      hubId: hub.id,
      stars: members.map((m) => m.id),
    };
  });

  const output = {
    meta: {
      algorithm: 'farthest-point+graph-voronoi',
      sectorCount: sectors.length,
      unit: 'parsecs',
    },
    sectors,
  };

  fs.writeFileSync(OUT_FILE, JSON.stringify(output, null, 2));
  const avgSize = (stars.length / sectors.length).toFixed(1);
  console.log(
    `Wrote ${sectors.length} regional sectors (avg ${avgSize} stars/sector) to ${OUT_FILE}`
  );
}

main();
