const GREEK_NAMES = {
  alf: 'Alpha',
  alp: 'Alpha',
  bet: 'Beta',
  gam: 'Gamma',
  del: 'Delta',
  eps: 'Epsilon',
  zet: 'Zeta',
  eta: 'Eta',
  the: 'Theta',
  iot: 'Iota',
  kap: 'Kappa',
  lam: 'Lambda',
  mu: 'Mu',
  nu: 'Nu',
  xi: 'Xi',
  omi: 'Omicron',
  pi: 'Pi',
  rho: 'Rho',
  sig: 'Sigma',
  tau: 'Tau',
  ups: 'Upsilon',
  phi: 'Phi',
  chi: 'Chi',
  psi: 'Psi',
  ome: 'Omega',
};

const CONSTELLATION_GENITIVES = {
  and: 'Andromedae',
  ant: 'Antliae',
  aps: 'Apodis',
  aqr: 'Aquarii',
  aql: 'Aquilae',
  ara: 'Arae',
  ari: 'Arietis',
  aur: 'Aurigae',
  boo: 'Bootis',
  cae: 'Caeli',
  cam: 'Camelopardalis',
  cnc: 'Cancri',
  cvn: 'Canum Venaticorum',
  cma: 'Canis Majoris',
  cmi: 'Canis Minoris',
  cap: 'Capricorni',
  car: 'Carinae',
  cas: 'Cassiopeiae',
  cen: 'Centauri',
  cep: 'Cephei',
  cet: 'Ceti',
  cha: 'Chamaeleontis',
  cir: 'Circini',
  col: 'Columbae',
  com: 'Comae Berenices',
  cra: 'Coronae Australis',
  crb: 'Coronae Borealis',
  crv: 'Corvi',
  crt: 'Crateris',
  cru: 'Crucis',
  cyg: 'Cygni',
  del: 'Delphini',
  dor: 'Doradus',
  dra: 'Draconis',
  equ: 'Equulei',
  eri: 'Eridani',
  for: 'Fornacis',
  gem: 'Geminorum',
  gru: 'Gruis',
  her: 'Herculis',
  hor: 'Horologii',
  hya: 'Hydrae',
  hyi: 'Hydri',
  ind: 'Indi',
  lac: 'Lacertae',
  leo: 'Leonis',
  lmi: 'Leonis Minoris',
  lep: 'Leporis',
  lib: 'Librae',
  lup: 'Lupi',
  lyn: 'Lyncis',
  lyr: 'Lyrae',
  men: 'Mensae',
  mic: 'Microscopii',
  mon: 'Monocerotis',
  mus: 'Muscae',
  nor: 'Normae',
  oct: 'Octantis',
  oph: 'Ophiuchi',
  ori: 'Orionis',
  pav: 'Pavonis',
  peg: 'Pegasi',
  per: 'Persei',
  phe: 'Phoenicis',
  pic: 'Pictoris',
  psc: 'Piscium',
  psa: 'Piscis Austrini',
  pup: 'Puppis',
  pyx: 'Pyxidis',
  ret: 'Reticuli',
  sge: 'Sagittae',
  sgr: 'Sagittarii',
  sco: 'Scorpii',
  scl: 'Sculptoris',
  sct: 'Scuti',
  ser: 'Serpentis',
  sex: 'Sextantis',
  tau: 'Tauri',
  tel: 'Telescopii',
  tri: 'Trianguli',
  tra: 'Trianguli Australis',
  tuc: 'Tucanae',
  uma: 'Ursae Majoris',
  umi: 'Ursae Minoris',
  vel: 'Velorum',
  vir: 'Virginis',
  vol: 'Volantis',
  vul: 'Vulpeculae',
};

export function expandBayerDesignation(name) {
  const normalized = name.trim().replace(/\s+/g, ' ');
  const bayerMatch = normalized.match(
    /^(\d+)?\s*([A-Z]{2,3})(\d*)\s*([A-Z]{3})$/i
  );

  if (bayerMatch) {
    const [, flamsteedNumber, greekAbbreviation, component, constellationAbbreviation] =
      bayerMatch;
    const greekName = GREEK_NAMES[greekAbbreviation.toLowerCase()];
    const constellationName =
      CONSTELLATION_GENITIVES[constellationAbbreviation.toLowerCase()];

    if (greekName && constellationName) {
      return `${flamsteedNumber ? `${flamsteedNumber} ` : ''}${greekName}${component} ${constellationName}`;
    }
  }

  const flamsteedMatch = normalized.match(/^(\d+)\s*([A-Z]{3})$/i);
  if (flamsteedMatch) {
    const [, flamsteedNumber, constellationAbbreviation] = flamsteedMatch;
    const constellationName =
      CONSTELLATION_GENITIVES[constellationAbbreviation.toLowerCase()];
    if (constellationName) {
      return `${flamsteedNumber} ${constellationName}`;
    }
  }

  return name;
}
