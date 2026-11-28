# 3D Space Opera Star Sector Map

A client-side 3D star sector map for tabletop RPG campaigns built with TypeScript, Vite, and Three.js.

## Local Testing & Development

### 1. Prerequisites
* **Node.js** (v18+ recommended) and **npm**

### 2. Generate Star & Jump Data (Phase 1+)
```bash
cd data-pipeline
npm install

# Place hyg_v38.csv in data-pipeline/raw/hyg_v38.csv, then run:
node build-stars.js
node build-jumps.js
```
This outputs `public/data/stars.json` and `public/data/jump-lines.json`. You only need to re-run `build-stars.js` if you change the sector radius, and `build-jumps.js` if you want to regenerate base jump lines.
Regional sectors use six non-green colors, balanced across farthest-point seeds and spaced apart in the bubble.

### System Security
Systems default to `LoSec` if they belong to a faction, otherwise `0Sec`. Override a system in the `systems` object in `public/data/campaign-lore.json` by star ID:
```json
"systems": {
  "0": { "security": "HiSec" }
}
```
Supported ratings are `HiSec`, `LoSec`, and `0Sec`. Route filters can exclude any combination of these ratings.

### 3. Run the Local Dev Server
From the project root:
```bash
npm install
npm run dev
```
Open the URL printed by Vite (typically `http://localhost:5173`). Changes to `src/` and `public/data/campaign-lore.json` will reflect immediately.

### 4. Test the Production Build (Pre-Vercel Check)
Before pushing to GitHub / Vercel, test the exact static bundle Vite builds:
```bash
npm run build
npm run preview
```
`npm run preview` serves the compiled `dist/` folder locally (typically at `http://localhost:4173`). This verifies that TypeScript compiles cleanly and static `/data/*.json` fetches work in production mode.

### 5. Type-Check & Logic Tests (Phase 2+)
```bash
npx tsc --noEmit
npm test
```
