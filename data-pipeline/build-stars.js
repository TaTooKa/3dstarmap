import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { parse } from 'csv-parse';
import { expandBayerDesignation } from './star-names.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RAW_DIR = path.join(__dirname, 'raw');
const OUT_FILE = path.resolve(__dirname, '../public/data/stars.json');

const radiusArg = process.argv.find((a) => a.startsWith('--radius='));
const RADIUS_PARSECS = radiusArg ? Number(radiusArg.split('=')[1]) : 15;

function findCatalogFile() {
  if (!fs.existsSync(RAW_DIR)) {
    throw new Error(`Missing raw data directory: ${RAW_DIR}`);
  }
  const preferred = [
    'hyg_v44.csv',
    'hyg_v44.csv.gz',
    'hyg_v38.csv',
    'hyg_v38.csv.gz',
  ];
  for (const name of preferred) {
    const full = path.join(RAW_DIR, name);
    if (fs.existsSync(full)) return full;
  }
  const fallback = fs
    .readdirSync(RAW_DIR)
    .find((f) => f.endsWith('.csv') || f.endsWith('.csv.gz'));
  if (!fallback) {
    throw new Error(`No .csv or .csv.gz catalog found in ${RAW_DIR}`);
  }
  return path.join(RAW_DIR, fallback);
}

function resolveStarName(row) {
  const proper = row.proper?.trim();
  if (proper) return proper;
  const bf = row.bf?.trim();
  if (bf) return expandBayerDesignation(bf);
  const gl = row.gl?.trim();
  if (gl) return gl;
  const hd = row.hd?.trim();
  if (hd) return `HD ${hd}`;
  const hip = row.hip?.trim();
  if (hip) return `HIP ${hip}`;
  return `HYG ${row.id}`;
}

function round(n, decimals = 4) {
  const factor = 10 ** decimals;
  return Math.round(n * factor) / factor;
}

async function main() {
  const inputPath = findCatalogFile();
  const stars = [];

  const fileStream = fs.createReadStream(inputPath);
  const inputStream = inputPath.endsWith('.gz')
    ? fileStream.pipe(zlib.createGunzip())
    : fileStream;

  const parser = inputStream.pipe(
    parse({
      columns: true,
      skip_empty_lines: true,
      trim: true,
    })
  );

  for await (const row of parser) {
    const x = Number(row.x);
    const y = Number(row.y);
    const z = Number(row.z);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      continue;
    }

    const dist = Math.hypot(x, y, z);
    if (dist > RADIUS_PARSECS) continue;

    const mag = Number(row.mag);
    stars.push({
      id: String(row.id),
      name: resolveStarName(row),
      x: round(x),
      y: round(y),
      z: round(z),
      spect: row.spect?.trim() || 'Unknown',
      mag: Number.isFinite(mag) ? round(mag, 2) : null,
    });
  }

  // Sort by distance from Sol so Sol ("0") is first
  stars.sort((a, b) => Math.hypot(a.x, a.y, a.z) - Math.hypot(b.x, b.y, b.z));

  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  const output = {
    meta: {
      radiusParsecs: RADIUS_PARSECS,
      unit: 'parsecs',
      source: path.basename(inputPath),
      starCount: stars.length,
    },
    stars,
  };

  fs.writeFileSync(OUT_FILE, JSON.stringify(output, null, 2));
  console.log(
    `Wrote ${stars.length} stars within ${RADIUS_PARSECS} pc to ${OUT_FILE}`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
