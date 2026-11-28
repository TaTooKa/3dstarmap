import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STARS_FILE = path.resolve(__dirname, '../public/data/stars.json');
const OUT_FILE = path.resolve(__dirname, '../public/data/jump-lines.json');

const ratioArg = process.argv.find((a) => a.startsWith('--ratio='));
const GABRIEL_RATIO = ratioArg ? Number(ratioArg.split('=')[1]) : 0.2;

function round(n, decimals = 4) {
  const factor = 10 ** decimals;
  return Math.round(n * factor) / factor;
}

function distSq(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return dx * dx + dy * dy + dz * dz;
}

function edgeKey(idA, idB) {
  return idA < idB ? `${idA}::${idB}` : `${idB}::${idA}`;
}

/**
 * Prim's algorithm in O(N^2) to guarantee 100% connectivity.
 */
function buildPrimMST(stars) {
  const n = stars.length;
  if (n <= 1) return [];

  const inTree = new Uint8Array(n);
  const minDistSq = new Float64Array(n).fill(Infinity);
  const parent = new Int32Array(n).fill(-1);

  minDistSq[0] = 0;
  const edges = [];

  for (let step = 0; step < n; step++) {
    let u = -1;
    let best = Infinity;
    for (let i = 0; i < n; i++) {
      if (!inTree[i] && minDistSq[i] < best) {
        best = minDistSq[i];
        u = i;
      }
    }

    if (u === -1) break;
    inTree[u] = 1;

    if (parent[u] !== -1) {
      edges.push({
        fromIdx: parent[u],
        toIdx: u,
        dist: Math.sqrt(best),
      });
    }

    const su = stars[u];
    for (let v = 0; v < n; v++) {
      if (inTree[v]) continue;
      const d2 = distSq(su, stars[v]);
      if (d2 < minDistSq[v]) {
        minDistSq[v] = d2;
        parent[v] = u;
      }
    }
  }

  return edges;
}

/**
 * Direct 3D Gabriel Graph: (i, j) is an edge iff no k != i, j lies strictly
 * inside the diametral sphere of segment (i, j).
 */
function findGabrielEdges(stars) {
  const n = stars.length;
  const gabriel = [];

  for (let i = 0; i < n; i++) {
    const a = stars[i];
    for (let j = i + 1; j < n; j++) {
      const b = stars[j];
      const mx = (a.x + b.x) * 0.5;
      const my = (a.y + b.y) * 0.5;
      const mz = (a.z + b.z) * 0.5;
      const d2 = distSq(a, b);
      const r2 = d2 * 0.25 - 1e-9;

      let blocked = false;
      for (let k = 0; k < n; k++) {
        if (k === i || k === j) continue;
        const c = stars[k];
        const dx = c.x - mx;
        const dy = c.y - my;
        const dz = c.z - mz;
        if (dx * dx + dy * dy + dz * dz < r2) {
          blocked = true;
          break;
        }
      }

      if (!blocked) {
        gabriel.push({
          fromIdx: i,
          toIdx: j,
          dist: Math.sqrt(d2),
        });
      }
    }
  }

  return gabriel;
}

function main() {
  if (!fs.existsSync(STARS_FILE)) {
    throw new Error(`Missing ${STARS_FILE}. Run build-stars.js first.`);
  }

  const { stars } = JSON.parse(fs.readFileSync(STARS_FILE, 'utf8'));
  const mstEdges = buildPrimMST(stars);
  const mstKeys = new Set(
    mstEdges.map((e) => edgeKey(stars[e.fromIdx].id, stars[e.toIdx].id))
  );

  const gabrielEdges = findGabrielEdges(stars);
  const nonMstGabriel = gabrielEdges
    .filter((e) => !mstKeys.has(edgeKey(stars[e.fromIdx].id, stars[e.toIdx].id)))
    .sort((a, b) => a.dist - b.dist);

  const extraCount = Math.round(nonMstGabriel.length * GABRIEL_RATIO);
  const selectedExtras = nonMstGabriel.slice(0, extraCount);

  const allEdges = [...mstEdges, ...selectedExtras].map((e) => ({
    from: stars[e.fromIdx].id,
    to: stars[e.toIdx].id,
    dist: round(e.dist),
  }));

  const output = {
    meta: {
      algorithm: 'mst+gabriel',
      gabrielRatio: GABRIEL_RATIO,
      unit: 'parsecs',
      mstEdgeCount: mstEdges.length,
      extraGabrielCount: selectedExtras.length,
      edgeCount: allEdges.length,
    },
    edges: allEdges,
  };

  fs.writeFileSync(OUT_FILE, JSON.stringify(output, null, 2));
  console.log(
    `Wrote ${allEdges.length} jump edges (${mstEdges.length} MST + ${selectedExtras.length} Gabriel) to ${OUT_FILE}`
  );
}

main();
