// Dev-only: rebuilds the Indonesia province set inside geo_data.html.
// Usage: node dev/make_geo_data.js [--in <ne_10m_admin_1_states_provinces.geojson>]
//
// Source: Natural Earth 10m admin-1 states and provinces. Natural Earth is in the
// public domain with no restrictions on use, which is why it is the source here:
// the file ships inside a product that is sold, and the common alternatives for
// Indonesian boundaries derive from GADM, whose terms forbid commercial
// redistribution.
//
// Without --in the file is fetched from the Natural Earth repository and cached
// under dev/.cache. The world set in geo_data.html is left byte-identical:
// regenerating it would change every country outline and risk breaking
// country-level matching for buyers already using it, for no gain here.
//
// What this fixes: the previous province set was a pre-2000 vintage. Banten was
// stored as "PROBANTEN" with no alias, so a workbook reporting Banten never
// shaded it. Papua sat under the obsolete Irian Jaya names, and Kepulauan Riau,
// Sulawesi Barat and Bangka-Belitung were missing or misspelled.
'use strict';
const fs = require('fs');
const path = require('path');
const https = require('https');

const ROOT = path.join(__dirname, '..');
const CACHE = path.join(__dirname, '.cache');
const NE_URL = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_admin_1_states_provinces.geojson';

// Coordinate precision. 2 decimals is about 1 km at the equator, comfortably
// finer than the map's own resolution: the whole archipelago spans about 46
// degrees of longitude across 704 px, so one pixel is roughly 0.065 degrees.
const PRECISION = 2;
// Douglas-Peucker tolerance in degrees, set just under a pixel at the rendered
// size. Rounding alone left 22k points and a 472 KB file; this is what brings the
// province set into the same size class as the world set it sits beside.
const SIMPLIFY_TOLERANCE = 0.05;
// Rings smaller than this (in square degrees) are dropped. Indonesia has
// thousands of islets that cost bytes and render as less than one pixel. A
// province's mainland is always far above the threshold.
const MIN_RING_AREA = 0.02;

// Province name aliases. Two rules, and the second one matters:
//
//   - A pure rename is aliased. "Irian Jaya Barat" and "Papua Barat" are the same
//     territory under two names, so an export using either shades the same shape.
//   - A subdivision is NOT aliased. Kalimantan Utara (split from Kalimantan Timur
//     in 2012) and the 2022 Papua splits have no polygon of their own here, and
//     pointing them at a parent province would shade a region the data never
//     mentioned and label it with the wrong name on hover. They fall to the
//     ranked table instead, and the "N of M regions shown on map" note says so.
//
// Every entry is lowercased and punctuation-stripped by geoNorm on the client, so
// only real spelling variants need listing.
const ALIASES = {
  'Aceh': ['aceh', 'di aceh', 'nanggroe aceh darussalam', 'daerah istimewa aceh'],
  'Bali': ['bali'],
  'Bangka-Belitung': ['bangka belitung', 'kepulauan bangka belitung', 'babel'],
  'Banten': ['banten'],
  'Bengkulu': ['bengkulu'],
  'Gorontalo': ['gorontalo'],
  'DKI Jakarta': ['jakarta', 'dki jakarta', 'dki', 'jakarta raya', 'daerah khusus ibukota jakarta',
                  'greater jakarta', 'jabodetabek'],
  'Jambi': ['jambi'],
  'Jawa Barat': ['jawa barat', 'west java', 'jabar'],
  'Jawa Tengah': ['jawa tengah', 'central java', 'jateng'],
  'Jawa Timur': ['jawa timur', 'east java', 'jatim'],
  'Kalimantan Barat': ['kalimantan barat', 'west kalimantan', 'west borneo', 'kalbar'],
  'Kalimantan Selatan': ['kalimantan selatan', 'south kalimantan', 'south borneo', 'kalsel'],
  'Kalimantan Tengah': ['kalimantan tengah', 'central kalimantan', 'central borneo', 'kalteng'],
  'Kalimantan Timur': ['kalimantan timur', 'east kalimantan', 'east borneo', 'kaltim'],
  'Kepulauan Riau': ['kepulauan riau', 'riau islands', 'kepri'],
  'Lampung': ['lampung'],
  'Maluku': ['maluku', 'moluccas'],
  'Maluku Utara': ['maluku utara', 'north maluku', 'malut'],
  'Nusa Tenggara Barat': ['nusa tenggara barat', 'nusatenggara barat', 'west nusa tenggara', 'ntb'],
  'Nusa Tenggara Timur': ['nusa tenggara timur', 'nusatenggara timur', 'east nusa tenggara', 'ntt'],
  // Papua kept its name through the 2022 splits, so this polygon is still the
  // province called Papua; it is simply larger than the present-day one.
  'Papua': ['papua', 'irian jaya', 'irian jaya timur'],
  'Papua Barat': ['papua barat', 'west papua', 'irian jaya barat'],
  'Riau': ['riau'],
  'Sulawesi Barat': ['sulawesi barat', 'west sulawesi', 'sulbar'],
  'Sulawesi Selatan': ['sulawesi selatan', 'south sulawesi', 'sulsel'],
  'Sulawesi Tengah': ['sulawesi tengah', 'central sulawesi', 'sulteng'],
  'Sulawesi Tenggara': ['sulawesi tenggara', 'southeast sulawesi', 'sultra'],
  'Sulawesi Utara': ['sulawesi utara', 'north sulawesi', 'sulut'],
  'Sumatera Barat': ['sumatera barat', 'sumatra barat', 'west sumatra', 'west sumatera', 'sumbar'],
  'Sumatera Selatan': ['sumatera selatan', 'sumatra selatan', 'south sumatra', 'south sumatera', 'sumsel'],
  'Sumatera Utara': ['sumatera utara', 'sumatra utara', 'north sumatra', 'north sumatera', 'sumut'],
  'Yogyakarta': ['yogyakarta', 'di yogyakarta', 'daerah istimewa yogyakarta', 'diy', 'jogja', 'jogjakarta']
};
// Natural Earth's own label -> the name this file publishes.
const RENAME = {'Jakarta Raya': 'DKI Jakarta'};

function fetchNE() {
  const dest = path.join(CACHE, 'ne_10m_admin_1_states_provinces.geojson');
  if (fs.existsSync(dest)) return dest;
  fs.mkdirSync(CACHE, {recursive: true});
  console.log('Fetching ' + NE_URL);
  return new Promise((resolve, reject) => {
    const out = fs.createWriteStream(dest);
    https.get(NE_URL, res => {
      if (res.statusCode !== 200) return reject(new Error('HTTP ' + res.statusCode));
      res.pipe(out);
      out.on('finish', () => { out.close(); resolve(dest); });
    }).on('error', reject);
  });
}

function ringArea(ring) {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    a += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  }
  return Math.abs(a / 2);
}

// Perpendicular distance from p to the segment a-b, in degrees.
function segDist(p, a, b) {
  let x = a[0], y = a[1];
  const dx = b[0] - x, dy = b[1] - y;
  if (dx !== 0 || dy !== 0) {
    const t = ((p[0] - x) * dx + (p[1] - y) * dy) / (dx * dx + dy * dy);
    if (t > 1) { x = b[0]; y = b[1]; }
    else if (t > 0) { x += dx * t; y += dy * t; }
  }
  return Math.sqrt((p[0] - x) * (p[0] - x) + (p[1] - y) * (p[1] - y));
}

// Douglas-Peucker, iterative so a long coastline cannot blow the stack.
function douglasPeucker(pts, tol) {
  if (pts.length < 3) return pts.slice();
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [lo, hi] = stack.pop();
    let far = -1, maxD = tol;
    for (let i = lo + 1; i < hi; i++) {
      const d = segDist(pts[i], pts[lo], pts[hi]);
      if (d > maxD) { maxD = d; far = i; }
    }
    if (far !== -1) {
      keep[far] = 1;
      stack.push([lo, far], [far, hi]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

// Simplify, round, then drop points that collapse onto their neighbour.
function thinRing(ring) {
  let pts = ring;
  // Open the ring so the closing duplicate does not anchor the simplification.
  if (pts.length > 1 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) {
    pts = pts.slice(0, -1);
  }
  if (pts.length < 3) return null;
  // Scale the tolerance to the ring: a flat tolerance reduced DKI Jakarta to five
  // points, and Jakarta is the region a lot of Indonesian campaigns rank first on.
  // Small provinces have short coastlines, so the extra detail is nearly free.
  const tol = Math.min(SIMPLIFY_TOLERANCE, Math.sqrt(ringArea(pts)) / 8);
  pts = douglasPeucker(pts, tol);
  const out = [];
  for (const pt of pts) {
    const x = +pt[0].toFixed(PRECISION);
    const y = +pt[1].toFixed(PRECISION);
    const last = out[out.length - 1];
    if (!last || last[0] !== x || last[1] !== y) out.push([x, y]);
  }
  // A ring needs three distinct points to enclose anything.
  if (out.length > 1 && out[0][0] === out[out.length - 1][0] && out[0][1] === out[out.length - 1][1]) out.pop();
  return out.length >= 3 ? out : null;
}

function simplify(geometry) {
  const polys = geometry.type === 'MultiPolygon' ? geometry.coordinates : [geometry.coordinates];
  const kept = [];
  for (const poly of polys) {
    const rings = [];
    for (const ring of poly) {
      const thin = thinRing(ring);
      if (!thin) continue;
      // The outer ring decides whether the polygon survives at all.
      if (rings.length === 0 && ringArea(thin) < MIN_RING_AREA) break;
      rings.push(thin.concat([thin[0]]));
    }
    if (rings.length) kept.push(rings);
  }
  if (!kept.length) return null;
  return kept.length === 1
    ? {type: 'Polygon', coordinates: kept[0]}
    : {type: 'MultiPolygon', coordinates: kept};
}

// Area-weighted centroid of the largest ring: good enough to place a label, and
// unlike a bounding-box centre it stays inside a crescent-shaped province.
function centroid(geometry) {
  const polys = geometry.type === 'MultiPolygon' ? geometry.coordinates : [geometry.coordinates];
  let best = null, bestArea = -1;
  for (const poly of polys) {
    const a = ringArea(poly[0]);
    if (a > bestArea) { bestArea = a; best = poly[0]; }
  }
  let cx = 0, cy = 0, area = 0;
  for (let i = 0, j = best.length - 1; i < best.length; j = i++) {
    const f = best[j][0] * best[i][1] - best[i][0] * best[j][1];
    area += f;
    cx += (best[j][0] + best[i][0]) * f;
    cy += (best[j][1] + best[i][1]) * f;
  }
  if (!area) return [+best[0][0].toFixed(2), +best[0][1].toFixed(2)];
  return [+(cx / (3 * area)).toFixed(2), +(cy / (3 * area)).toFixed(2)];
}

function countPoints(fc) {
  let n = 0;
  const walk = c => {
    if (typeof c[0] === 'number') { n++; return; }
    c.forEach(walk);
  };
  fc.features.forEach(f => walk(f.geometry.coordinates));
  return n;
}

(async function main() {
  const argIn = process.argv.indexOf('--in');
  const src = argIn !== -1 ? process.argv[argIn + 1] : await fetchNE();
  const ne = JSON.parse(fs.readFileSync(src, 'utf8'));
  const raw = ne.features.filter(f => {
    const p = f.properties || {};
    return p.iso_a2 === 'ID' || p.admin === 'Indonesia';
  });
  if (!raw.length) throw new Error('no Indonesian features in ' + src);

  const features = [];
  const missingAlias = [];
  for (const f of raw) {
    const neName = f.properties.name;
    const name = RENAME[neName] || neName;
    const geometry = simplify(f.geometry);
    if (!geometry) { console.log('  dropped (no ring above threshold): ' + name); continue; }
    const aliases = ALIASES[name];
    if (!aliases) missingAlias.push(name);
    features.push({
      properties: {
        name: name,
        iso: f.properties.iso_3166_2 || '',
        aliases: aliases || [name.toLowerCase()],
        centroid: centroid(geometry)
      },
      geometry: geometry
    });
  }
  features.sort((a, b) => a.properties.name.localeCompare(b.properties.name));
  if (missingAlias.length) {
    // Loud rather than silent: an unaliased province only matches its own exact
    // spelling, which is the bug this script exists to fix.
    console.log('WARNING no alias list for: ' + missingAlias.join(', '));
  }

  const target = path.join(ROOT, 'geo_data.html');
  const current = fs.readFileSync(target, 'utf8');
  const m = current.match(/window\.BD_GEO = (\{[\s\S]*?\});?\s*<\/script>/);
  if (!m) throw new Error('could not locate window.BD_GEO in geo_data.html');
  const existing = JSON.parse(m[1]);
  const idn = {type: 'FeatureCollection', features: features};

  const header = [
    '<script>',
    '// Dev-generated by dev/make_geo_data.js: simplified GeoJSON for the',
    '// geolocation choropleth (world countries + Indonesia provinces).',
    '// Coordinates reduced to low precision; only used to shade regions that match',
    '// the data. No external map service.',
    '//',
    '// Indonesia provinces come from Natural Earth 10m admin-1, which is public',
    '// domain. Aliases cover the Indonesian and English spellings of each name.',
    '// Provinces created by a split (Kalimantan Utara, and the 2022 Papua',
    '// provinces) have no polygon of their own and are deliberately not aliased to',
    '// a parent: shading the parent would attribute the data to a region it never',
    '// named. Those rows appear in the ranked table instead.'
  ].join('\n');

  const out = header + '\nwindow.BD_GEO = ' +
    JSON.stringify({world: existing.world, idn: idn}) + ';\n</script>\n';
  fs.writeFileSync(target, out);

  console.log('provinces: ' + features.length + ', points: ' + countPoints(idn));
  console.log('geo_data.html: ' + (current.length / 1024).toFixed(0) + ' KB -> ' +
    (out.length / 1024).toFixed(0) + ' KB');
})().catch(e => { console.error(e.message); process.exit(1); });
