// Dev-only: end-to-end UI + dataset checks. Three parts:
//   A. Run the rich dev/dataset.js through the real ConfigService/DataService
//      (Apps Script stubbed in a vm), auto-configure, and assert every source
//      type populates so all industry templates have data.
//   B. Render dashboard.html headlessly (Chromium) against that payload for
//      several verticals and assert the right sections appear AND fill.
//   C. Render sidebar.html headlessly and check the Start wizard mapping and the
//      display.sections config round-trip.
//
// Parts B/C need a Chromium binary. Set CHROME_BIN, else the pre-installed
// Playwright Chromium is used, else the check is skipped with a clear message.
// Usage: node dev/test_ui.js
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const vm = require('vm');
const {execFileSync} = require('child_process');
const dataset = require('./dataset');

const ROOT = path.join(__dirname, '..');
let failures = 0;
function check(label, cond, detail) {
  if (cond) console.log('  ✓ ' + label);
  else { failures++; console.error('  ✗ ' + label + (detail !== undefined ? ' -- ' + JSON.stringify(detail) : '')); }
}

// ---------------------------------------------------------------------------
// Part A: dataset -> payload through the real server code
// ---------------------------------------------------------------------------
console.log('\n[A] rich dataset auto-detects through DataService');
const {tabs} = dataset.build();
// Adapt dataset aoa ([header, ...rows]) to the {headers, rows} shape the stub wants.
const SHEETS = {};
Object.keys(tabs).forEach(name => { SHEETS[name] = {headers: tabs[name][0], rows: tabs[name].slice(1)}; });

const docProps = {};
function makeSheet(name, tab) {
  return {
    getName: () => name,
    getLastColumn: () => tab.headers.length,
    getLastRow: () => tab.rows.length + 1,
    getRange: (row, col, numRows, numCols) => ({
      getValues: () => {
        if (row === 1) return [tab.headers.slice(col - 1, col - 1 + numCols)];
        return tab.rows.slice(row - 2, row - 2 + numRows).map(r => r.slice(col - 1, col - 1 + numCols));
      }
    })
  };
}
const sandbox = {
  console,
  SpreadsheetApp: {
    getActiveSpreadsheet: () => ({
      getSheets: () => Object.keys(SHEETS).map(n => makeSheet(n, SHEETS[n])),
      getSheetByName: n => SHEETS[n] ? makeSheet(n, SHEETS[n]) : null,
      getSpreadsheetTimeZone: () => 'Asia/Jakarta'
    }),
    getUi: () => { throw new Error('UI not available in tests'); }
  },
  PropertiesService: {
    getDocumentProperties: () => ({
      getProperty: k => (k in docProps ? docProps[k] : null),
      setProperty: (k, v) => { docProps[k] = v; },
      setProperties: obj => { Object.assign(docProps, obj); },
      deleteProperty: k => { delete docProps[k]; }
    }),
    getUserProperties: () => ({getProperty: () => null, setProperty: () => {}})
  },
  Utilities: {
    formatDate: (date) => {
      const p = x => String(x).padStart(2, '0');
      return date.getFullYear() + '-' + p(date.getMonth() + 1) + '-' + p(date.getDate());
    }
  },
  HtmlService: {}, UrlFetchApp: {}
};
vm.createContext(sandbox);
for (const f of ['ConfigService.gs', 'DataService.gs']) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), sandbox, {filename: f});
}
const payload = vm.runInContext('getDashboardData()', sandbox); // auto-configures from all tabs
const cfg = payload.config || {};
check('auto-config created sources', (cfg.sources || []).length >= 6, (cfg.sources || []).map(s => s.name + ':' + s.sourceType));
check('ads rows present', payload.ads.rows.length > 0, payload.meta);
check('mmp (app) rows present -> app + retention fill', payload.mmp.rows.length > 0, payload.meta);
check('web (GA4) rows present -> b2b/saas/local fill', payload.web.rows.length > 0, payload.meta);
check('store rows present -> ecommerce/marketplace/creator fill', payload.store.rows.length > 0, payload.meta);
check('store has multiple categories', (() => {
  const ci = payload.store.cols.indexOf('category');
  return new Set(payload.store.rows.map(r => r[ci])).size >= 4;
})(), payload.store.cols);
check('grouping present', (payload.groupings || []).length > 0, payload.meta && payload.meta.groupCount);
// The Meta lead-gen shape: results spread over three columns, none called
// "Conversions". These reaching the payload is what stops the KPI row and every
// cost-per-result reading zero.
(function () {
  const col = k => payload.ads.cols.indexOf(k);
  const sum = k => col(k) < 0 ? null : payload.ads.rows.reduce((s, r) => s + (r[col(k)] || 0), 0);
  check('ads payload carries reach', sum('reach') > 0, sum('reach'));
  check('ads payload carries landing page views', sum('landingViews') > 0, sum('landingViews'));
  check('ads payload carries all three result columns',
    sum('conversions') > 0 && sum('conversions2') > 0 && sum('conversions3') > 0,
    {c1: sum('conversions'), c2: sum('conversions2'), c3: sum('conversions3')});
})();
check('breakdown rows present', payload.breakdown.rows.length > 0, payload.meta && payload.meta.breakdownRows);
var _bki = payload.breakdown.cols.indexOf('kind');
var _kinds = {};
payload.breakdown.rows.forEach(function (r) { _kinds[r[_bki]] = 1; });
['age', 'gender', 'device', 'placement', 'geo', 'creative'].forEach(function (k) {
  check('breakdown kind present: ' + k, !!_kinds[k], Object.keys(_kinds));
});
// ads = platform + sheet prefixes + 17 roles; breakdown = kind + platform + 13.
check('payload fixed-column counts match role lists',
  payload.ads.fixed === 19 && payload.mmp.fixed === 16 && payload.web.fixed === 6 &&
  payload.store.fixed === 7 && payload.breakdown.fixed === 15,
  {ads: payload.ads.fixed, mmp: payload.mmp.fixed, web: payload.web.fixed,
   store: payload.store.fixed, breakdown: payload.breakdown.fixed});

// ---------------------------------------------------------------------------
// Locate a Chromium binary for Parts B/C.
// ---------------------------------------------------------------------------
function findChrome() {
  if (process.env.CHROME_BIN && fs.existsSync(process.env.CHROME_BIN)) return process.env.CHROME_BIN;
  const globs = ['/opt/pw-browsers'];
  for (const base of globs) {
    if (!fs.existsSync(base)) continue;
    for (const d of fs.readdirSync(base)) {
      if (!/^chromium-\d+$/.test(d)) continue;
      const p = path.join(base, d, 'chrome-linux', 'chrome');
      if (fs.existsSync(p)) return p;
    }
  }
  for (const p of ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser']) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}
const CHROME = findChrome();

const dashHtml = fs.readFileSync(path.join(ROOT, 'dashboard.html'), 'utf8');
const sideHtml = fs.readFileSync(path.join(ROOT, 'sidebar.html'), 'utf8');
const sharedHtml = fs.readFileSync(path.join(ROOT, 'js_shared.html'), 'utf8');
const stylesHtml = fs.readFileSync(path.join(ROOT, 'styles_shared.html'), 'utf8');
const geoHtml = fs.readFileSync(path.join(ROOT, 'geo_data.html'), 'utf8');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'dbdash-ui-'));

function dumpDom(html) {
  const file = path.join(TMP, 'page-' + Math.abs(hash(html)) + '.html');
  fs.writeFileSync(file, html);
  return execFileSync(CHROME, ['--headless', '--disable-gpu', '--no-sandbox', '--disable-crash-reporter',
    '--virtual-time-budget=4000', '--dump-dom', 'file://' + file],
    {encoding: 'utf8', maxBuffer: 96 * 1024 * 1024, timeout: 60000, stdio: ['ignore', 'pipe', 'ignore']});
}
function hash(s) { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return h; }

const STUB_LIBS = `<script>
  window.Chart=function(){this.destroy=function(){};this.update=function(){};};
  window.TomSelect=function(){this.destroy=function(){};this.clear=function(){};this.getValue=function(){return[];};};
</script>`;

// ---------------------------------------------------------------------------
// Part B: dashboard per vertical, against the rich payload
// ---------------------------------------------------------------------------
function dashFor(vertical, sections, aiOn, payloadOverride) {
  const p = payloadOverride || JSON.parse(JSON.stringify(payload));
  p.config = p.config || {}; p.config.display = p.config.display || {};
  p.config.display.vertical = vertical;
  if (sections) p.config.display.sections = sections;
  const stub = `${STUB_LIBS}<script>
    window.google={script:{run:null}};
    (function(){var P=${JSON.stringify(p)};
      function runner(){var ok=function(){},er=function(){};var api={
        withSuccessHandler:function(f){ok=f;return api;},withFailureHandler:function(f){er=f;return api;},
        getDashboardData:function(){setTimeout(function(){ok(P);},0);},getConfig:function(){ok(P.config);},saveConfig:function(){ok();},
        askAI:function(){},showDashboard:function(){},showSidebar:function(){},showAISettings:function(){},getSheetNames:function(){ok([]);},
        getSheetHeaders:function(){ok([]);},getCampaignSamples:function(){ok([]);},autoDetectSource:function(){ok(null);},
        checkLicense:function(){ok({skipped:true});},getUpdateInfo:function(){ok({updateAvailable:false});},
        hasAISettings:function(){ok(${aiOn ? 'true' : 'false'});},aiClassifyGoals:function(){ok({});},
        appendManualRow:function(){setTimeout(function(){ok({ok:true, sheet:'Google', rowIndex:99});},0);},
        getRecentRows:function(){setTimeout(function(){ok({ok:true, headers:['Date','Campaign'], rows:[]});},0);}};return api;}
      Object.defineProperty(window.google.script,'run',{get:runner});
      window.addEventListener('error',function(e){var d=document.createElement('div');d.id='__err';d.textContent=e.message+' @line '+e.lineno+':'+e.colno+(e.error&&e.error.stack?(' || '+String(e.error.stack).split('\\n').slice(0,3).join(' <> ')):'');document.body.appendChild(d);});
      // The console renders only the active view; walk every view once so the
      // dumped DOM contains all of them, ending back on Overview.
      var walked=false;
      var t=setInterval(function(){
        if(walked||!window.G||!window.G.cur)return;
        walked=true;clearInterval(t);
        ['campaigns','platforms','alerts','dataEntry','settings','overview'].forEach(function(v){
          try{showView(v);}catch(e){}
        });
        // Probe the conversion arithmetic. Rendered tables format and truncate,
        // so assert on the computed numbers rather than on the DOM text.
        try{
          var probe={rows:[]};
          campaignTableRows(G.cur.sets).forEach(function(r){
            probe.rows.push({campaign:r.campaign,goal:r.goal,platform:r.platform,
              installs:r.installs||0,purchases:r.purchases||0,webPurchases:r.webPurchases||0,
              conversions:r.conversions||0,
              mmp_installs:r.mmp_installs||0,mmp_purchases:r.mmp_purchases||0,
              web_purchases:r.web_purchases||0,convs:campaignConvs(r)});
          });
          var d=document.createElement('script');
          d.type='application/json';d.id='__probe';d.textContent=JSON.stringify(probe);
          document.body.appendChild(d);
        }catch(e){}
      },100);
    })();
  </script>`;
  let html = dashHtml.replace(/<\?!=\s*include\('js_shared'\)\s*\?>/, sharedHtml)
    .replace(/<\?!=\s*include\('styles_shared'\)\s*\?>/, stylesHtml)
    .replace(/<\?!=\s*include\('geo_data'\)\s*\?>/, geoHtml);
  return html.replace(/<head>/i, '<head>' + stub);
}
function hasSection(dom, id) { return new RegExp('<div class="section-body[^"]*" id="' + id + '"').test(dom); }
function sectionInner(dom, id) {
  const m = dom.match(new RegExp('id="' + id + '"[^>]*>([\\s\\S]*?)(?=<div><button class="section-title|<div class="footer-note")'));
  return m ? m[1] : '';
}

// A missing browser used to print "All UI checks passed" and exit 0 with about
// two thirds of this file never run. Skipping is now explicit and non-zero, so
// a CI box without Chromium cannot report green. ALLOW_UI_SKIP=1 opts out.
let skippedBrowserChecks = false;
if (!CHROME) {
  skippedBrowserChecks = true;
  console.error('\n[B/C] SKIPPED: no Chromium found. Set CHROME_BIN, or ALLOW_UI_SKIP=1 to accept the gap.');
} else {
  console.log('\n[B] dashboard renders and fills sections per template (Chromium: ' + path.basename(path.dirname(path.dirname(CHROME))) + ')');
  const errOf = dom => (dom.match(/id="__err">([^<]*)</) || [])[1];
  const envErr = e => !e || /Chart is not defined|TomSelect is not defined/.test(e);

  const probeOf = dom => {
    const m = dom.match(/id="__probe"[^>]*>([\s\S]*?)<\/script>/);
    return m ? JSON.parse(m[1]) : null;
  };

  let dom = dumpDom(dashFor('app'));
  check('app: no unexpected JS error', envErr(errOf(dom)), errOf(dom));
  check('app: retention shown + filled', hasSection(dom, 'retention') && /retention-card/.test(sectionInner(dom, 'retention')));
  check('app: breakdown legend filled', /legend-item/.test(sectionInner(dom, 'objective')));

  // Conversion arithmetic. Goal routing moves the generic "Conversions" column
  // into installs/purchases; leaving it populated as well made every consumer
  // that sums both count each conversion twice (doubled platform-card
  // conversions, halved CPA). No test asserted a conversion count before, which
  // is exactly why that regression shipped.
  {
    const probe = probeOf(dom);
    check('probe: campaign rows captured', !!probe && probe.rows.length > 0, probe && probe.rows.length);
    if (probe) {
      const routed = probe.rows.filter(r => r.goal === 'Install' || r.goal === 'Purchase');
      check('routed campaigns exist in the fixture', routed.length > 0, probe.rows.map(r => r.goal));
      check('routed rows keep no residual generic conversions',
        routed.every(r => r.conversions === 0),
        routed.filter(r => r.conversions !== 0).slice(0, 3));
      // Attribution-tool outcomes win when present; otherwise the ad platform's
      // own columns are used. It must be one or the other, never their sum.
      const joined = r => r.mmp_installs + r.mmp_purchases + r.web_purchases;
      const adsOnly = r => r.installs + r.purchases + r.webPurchases + r.conversions;
      check('campaignConvs picks one source, never sums both',
        probe.rows.every(r => r.convs === (joined(r) || adsOnly(r))),
        probe.rows.filter(r => r.convs !== (joined(r) || adsOnly(r))).slice(0, 3));
      check('campaignConvs never exceeds joined + ads (no double count)',
        probe.rows.every(r => r.convs <= Math.max(joined(r), adsOnly(r))),
        probe.rows.filter(r => r.convs > Math.max(joined(r), adsOnly(r))).slice(0, 3));
    }
  }

  // Ads-only setup: no attribution tool at all, which is the case commit
  // 761b1e0's fallback was written for and where the double count showed up.
  {
    const adsOnlyPayload = JSON.parse(JSON.stringify(payload));
    adsOnlyPayload.mmp = {cols: adsOnlyPayload.mmp.cols, rows: [], fixed: adsOnlyPayload.mmp.fixed};
    adsOnlyPayload.web = {cols: adsOnlyPayload.web.cols, rows: [], fixed: adsOnlyPayload.web.fixed};
    const aoDom = dumpDom(dashFor('ecommerce', null, false, adsOnlyPayload));
    const aoProbe = probeOf(aoDom);
    check('ads-only: probe captured', !!aoProbe && aoProbe.rows.length > 0, aoProbe && aoProbe.rows.length);
    if (aoProbe) {
      const adsOnly = r => r.installs + r.purchases + r.webPurchases + r.conversions;
      check('ads-only: no attribution outcomes present',
        aoProbe.rows.every(r => r.mmp_installs === 0 && r.mmp_purchases === 0 && r.web_purchases === 0));
      check('ads-only: each conversion counted exactly once',
        aoProbe.rows.every(r => r.convs === adsOnly(r)),
        aoProbe.rows.filter(r => r.convs !== adsOnly(r)).slice(0, 3));
      const routedInstall = aoProbe.rows.find(r => r.goal === 'Install' && r.installs > 0);
      check('ads-only: a routed Install campaign is not doubled',
        !!routedInstall && routedInstall.convs === routedInstall.installs,
        routedInstall);
    }
  }

  // Console shell: rail, views, badge, drawer, per-view content.
  check('shell: rail renders all six views',
    ['overview', 'campaigns', 'platforms', 'alerts', 'dataEntry', 'settings'].every(v => dom.includes('id="nav_' + v + '"')));
  check('shell: view containers present', /data-view="overview"/.test(dom) && /data-view="platforms"/.test(dom) && /data-view="settings"/.test(dom));
  check('shell: alerts badge element present', /id="alertsBadge"/.test(dom));
  check('shell: filter drawer holds the pill groups', /id="filterDrawer"/.test(dom) && /id="platformPills"/.test(dom) && /id="goalPills"/.test(dom));
  check('shell: wordmark present', /Databridge<em>\.id<\/em>/.test(dom));
  check('shell: nav items carry line icons',
    (dom.match(/class="nav-item[^"]*"[^>]*><svg class="icon"/g) || []).length >= 6,
    (dom.match(/class="nav-item[^"]*"[^>]*><svg class="icon"/g) || []).length);
  check('shell: brand mark is a stroked mark, not filled bars',
    /class="brand-mark"/.test(dom) && !/<rect[^>]*class="brand-mark"/.test(dom) &&
    /stroke="var\(--accent\)"/.test(dom));
  const adsPlatCount = new Set(payload.ads.rows.map(r => r[0])).size;
  check('platforms: one card per ads platform', (dom.match(/class="card platform-card"/g) || []).length >= adsPlatCount,
    {cards: (dom.match(/class="card platform-card"/g) || []).length, platforms: adsPlatCount});
  check('alerts: list rendered', /id="alertsList"/.test(dom));
  check('dataEntry: form with destination select', /id="dataEntryForm"/.test(dom) && /id="entrySheet"/.test(dom) && /id="entrySubmit"/.test(dom));
  check('settings: sections + KPIs checklists render', /id="setSections"/.test(dom) && /data-kpi=/.test(dom));
  check('overview: insights preview card present', /id="insightsPreview"/.test(dom));
  check('overview: top campaigns table filled', /id="topCampaignsWrap"/.test(dom) && /<td/.test(sectionInner(dom, 'topCampaigns')));
  check('overview: kpi sparklines drawn', /class="spark"/.test(dom));

  // Zero-value KPI regression: zero spend still renders the hero card as 0.
  {
    const pZero = JSON.parse(JSON.stringify(payload));
    const ci = pZero.ads.cols.indexOf('cost');
    pZero.ads.rows.forEach(r => { r[ci] = 0; });
    const domZ = dumpDom(dashFor('app', null, false, pZero));
    check('kpi: zero spend still renders the hero card', /kpi-card hero/.test(domZ) && /val zero/.test(domZ));
  }

  // The lead-generation preset against an ad-platform-only workbook: no GA4, no
  // MMP, no store. Its KPI list used to be all GA4 and MMP metrics, so a
  // Meta-only export showed spend, impressions and clicks and nothing about
  // leads. A label div can contain the aggregation badge, so the capture has to
  // allow nested tags.
  {
    const pAds = JSON.parse(JSON.stringify(payload));
    pAds.mmp.rows = []; pAds.web.rows = []; pAds.store.rows = [];
    const domL = dumpDom(dashFor('leadgen', null, false, pAds));
    const grid = (domL.match(/id="kpiGrid"[\s\S]*?<\/section>/) || [domL])[0];
    const kpiLabels = (grid.match(/<div class="lbl">[\s\S]*?<\/div>/g) || [])
      // Drop the aggregation badge outright; its "i" would otherwise survive the
      // tag strip and be read as part of the label.
      .map(s => s.replace(/<span class="agg-badge"[\s\S]*?<\/span>/g, '')
                 .replace(/<[^>]*>/g, '').trim());
    check('leadgen: a Leads KPI card renders', kpiLabels.indexOf('Leads') !== -1, kpiLabels);
    check('leadgen: reach and frequency render',
      kpiLabels.indexOf('Reach') !== -1 && kpiLabels.indexOf('Frequency') !== -1, kpiLabels);
    check('leadgen: landing page views render', kpiLabels.indexOf('Landing Page Views') !== -1, kpiLabels);
    // vertical.pin keeps only spend and leads at zero; the optional GA4 and MMP
    // entries must not leave dead cards behind on a workbook that lacks them.
    check('leadgen: absent web and app metrics leave no zero cards',
      kpiLabels.indexOf('Landing sessions') === -1 && kpiLabels.indexOf('Qualified leads') === -1 &&
      kpiLabels.indexOf('Leads (web analytics)') === -1, kpiLabels);
  }

  // Breakdown sections (data present in the rich dataset for every kind).
  check('geo: section shown', hasSection(dom, 'geo'));
  check('geo: table filled', /<td/.test(sectionInner(dom, 'geo')));
  check('geo: choropleth svg rendered', /geo-svg/.test(sectionInner(dom, 'geo')) && /<path /.test(sectionInner(dom, 'geo')));
  check('geo: map match note present', /shown on map/.test(sectionInner(dom, 'geo')));
  var geoInner = sectionInner(dom, 'geo');
  // Discrete steps plus a labelled legend, so a fill can be read back to a range;
  // a continuous opacity ramp could not be. The step count comes from GEO_STEPS,
  // which is set by what the ordinal palette check passes, not by preference.
  var geoSteps = parseInt((dashHtml.match(/var GEO_STEPS = (\d+)/) || [])[1], 10);
  check('geo: bucket scale legend matches GEO_STEPS',
    geoSteps >= 3 && /class="geo-scale"/.test(geoInner) &&
    (geoInner.match(/<i style="background:/g) || []).length === geoSteps,
    {geoSteps: geoSteps, swatches: (geoInner.match(/<i style="background:[^"]*"/g) || []).length});
  check('geo: top five panel ranked', /class="geo-top-row"/.test(geoInner) &&
    /of total/.test(geoInner));
  // The fixture deliberately includes two countries alongside Indonesian
  // provinces, so the note must report a subset rather than claiming a full match.
  check('geo: note reports a subset when regions are off the map', (function () {
    var m = geoInner.match(/(\d+) of (\d+) regions shown on map/);
    return !!m && parseInt(m[1], 10) > 0 && parseInt(m[1], 10) < parseInt(m[2], 10);
  })(), (geoInner.match(/\d+ of \d+ regions shown on map/) || [])[0]);
  // The tooltip is the only place most of these metrics appear on the map, so it
  // has to be reachable without a mouse.
  check('geo: map paths are focusable', /<path [^>]*tabindex="0"/.test(geoInner));
  check('geo: map paths carry a metric aria-label', /<path [^>]*aria-label="[^"]+/.test(geoInner));
  var genderInner = sectionInner(dom, 'gender');
  check('gender: legend filled', hasSection(dom, 'gender') && /legend-item/.test(genderInner));
  check('gender: split bar segments carry percentages',
    /class="split-seg"/.test(genderInner) && /\d+\.\d%<\/span>/.test(genderInner));
  check('gender: split bar widths sum to 100%', (function () {
    var w = (genderInner.match(/class="split-seg" style="width:([\d.]+)%/g) || [])
      .map(function (s) { return parseFloat(s.replace(/.*width:/, '')); });
    if (!w.length) return false;
    return Math.abs(w.reduce(function (a, b) { return a + b; }, 0) - 100) < 0.5;
  })(), genderInner.match(/width:[\d.]+%/g));
  check('gender: per-gender tiles rendered', /class="bd-tile"/.test(genderInner));
  var ageInner = sectionInner(dom, 'age');
  check('age: table filled', hasSection(dom, 'age') && /<td/.test(ageInner));
  // Age is an ordered scale: it must read low to high whatever the values do.
  check('age: rows in ascending age order', (function () {
    var lead = (ageInner.match(/<td class="txt" title="[^"]*"/g) || [])
      .map(function (s) { var m = s.match(/\d+/); return m ? parseInt(m[0], 10) : -1; })
      .filter(function (v) { return v >= 0; });
    if (lead.length < 3) return false;
    for (var i = 1; i < lead.length; i++) if (lead[i] < lead[i - 1]) return false;
    return true;
  })(), (ageInner.match(/<td class="txt" title="[^"]*"/g) || []).slice(0, 8));

  var mixInner = sectionInner(dom, 'platformMix');
  check('platformMix: section shown', hasSection(dom, 'platformMix'));
  check('platformMix: one card per platform',
    (mixInner.match(/class="card platform-card"/g) || []).length >= 2,
    (mixInner.match(/class="card platform-card"/g) || []).length);
  check('platformMix: placements nested inside the cards',
    /class="pf-mix-sub"/.test(mixInner) && /class="pf-place"/.test(mixInner));
  check('platformMix: known platforms get a mark, not initials',
    /class="pf-mark"/.test(mixInner), mixInner.indexOf('pf-mark'));
  check('device: table filled', hasSection(dom, 'device') && /<td/.test(sectionInner(dom, 'device')));
  check('placement: table filled', hasSection(dom, 'placement') && /<td/.test(sectionInner(dom, 'placement')));
  check('creativeTable: shown + rows', hasSection(dom, 'creativeTable') && /<td/.test(sectionInner(dom, 'creativeTable')));

  // Auto-hide: with no breakdown rows, none of the breakdown sections appear.
  const savedBd = payload.breakdown.rows;
  payload.breakdown.rows = [];
  const domNoBd = dumpDom(dashFor('app'));
  payload.breakdown.rows = savedBd;
  check('auto-hide: geo hidden when no data', !hasSection(domNoBd, 'geo'));
  check('auto-hide: gender hidden when no data', !hasSection(domNoBd, 'gender'));
  check('auto-hide: creativeTable hidden when no data', !hasSection(domNoBd, 'creativeTable'));
  check('auto-hide: platformMix hidden when no data', !hasSection(domNoBd, 'platformMix'));
  check('auto-hide: campaign table still shown', hasSection(domNoBd, 'campaignTable'));

  // AI: no key -> rule-based insights, no floating widget. With a key -> widget appears.
  check('AI off: rule-based insights render', /insight-group-title/.test(sectionInner(dom, 'insights')));
  check('AI off: no floating widget', !/id="aiFab"/.test(dom));
  const domAI = dumpDom(dashFor('app', null, true));
  check('AI on: floating widget present', /id="aiFab"/.test(domAI) && /id="aiDock"/.test(domAI));
  check('AI on: insights offer AI analysis', /Generate AI analysis/.test(domAI));

  // Filter controls: previous-period toggle + contains filter.
  check('controls: compare-prev toggle present + checked', /id="comparePrevToggle"[^>]*checked/.test(dom));
  check('controls: campaign contains/notcontains present', /id="campMode"/.test(dom) && /Does not contain/.test(dom) && /id="campText"/.test(dom));

  dom = dumpDom(dashFor('marketplace'));
  check('marketplace: funnels hidden', !hasSection(dom, 'funnels'));
  check('marketplace: productTable shown + has rows', hasSection(dom, 'productTable') && /<td/.test(sectionInner(dom, 'productTable')));
  check('marketplace: breakdown title = Revenue by Product Category', /Revenue by Product Category/.test(dom));
  check('marketplace: breakdown legend filled', /legend-item/.test(sectionInner(dom, 'objective')));

  dom = dumpDom(dashFor('b2b'));
  check('b2b: productTable hidden', !hasSection(dom, 'productTable'));
  check('b2b: funnels shown', hasSection(dom, 'funnels'));
  check('b2b: breakdown legend filled', /legend-item/.test(sectionInner(dom, 'objective')));

  dom = dumpDom(dashFor('creator'));
  check('creator: GMV by Product title', /GMV by Product/.test(dom));
  check('creator: productTable has rows', /<td/.test(sectionInner(dom, 'productTable')));

  dom = dumpDom(dashFor('marketplace', {campaignTable: false}));
  check('override: campaignTable hidden', !hasSection(dom, 'campaignTable'));
  check('override: insights still shown', hasSection(dom, 'insights'));

  // -------------------------------------------------------------------------
  // Part C: sidebar wizard + config round-trip
  // -------------------------------------------------------------------------
  console.log('\n[C] sidebar wizard + config round-trip');
  const verify = `<script>window.__t=(function(){var o={err:null,s:{}};try{
    document.getElementById('wizSell').value='products';document.getElementById('wizWhere').value='marketplace';document.getElementById('wizApp').value='no';
    runWizard();o.s.picked=document.getElementById('verticalSel').value;
    o.s.wizHasFocus=document.getElementById('wizResult').innerHTML.indexOf('Focus chart')>-1;
    applyVertical();var m={};document.querySelectorAll('[data-section]').forEach(function(cb){m[cb.dataset.section]=cb.checked;});o.s.afterApply=m;
    o.s.detailsShown=document.getElementById('verticalDetails').innerHTML.indexOf('Focus chart')>-1;
    var c=collectConfig();o.s.cv=c.display.vertical;o.s.cs=c.display.sections;o.s.cprev=c.display.comparePrevious;
    o.s.hasNewKeys=!!(document.querySelector('[data-section="alerts"]')&&document.querySelector('[data-section="dataEntry"]')&&document.querySelector('[data-section="platformCards"]'));
    o.s.newKeysCollected=('alerts' in c.display.sections)&&('dataEntry' in c.display.sections);
    window.__loadCfg={sources:[{name:'Meta',sourceType:'ads',platform:'Meta',columnMap:{}}],naming:{},customMetrics:[],display:{vertical:'b2b',sections:{ai:false,funnels:true},visibleKpis:{}}};
    loadConfig();o.s.lv=document.getElementById('verticalSel').value;o.s.lai=document.querySelector('[data-section="ai"]').checked;
  }catch(e){o.err=e.message;}if(window.__err)o.err=(o.err||'')+' [onerror] '+window.__err;return o;})();
  var d=document.createElement('div');d.id='__r';d.textContent=JSON.stringify(window.__t);document.body.appendChild(d);</script>`;
  const sideStub = `${STUB_LIBS}<script>window.google={script:{run:null}};window.__loadCfg=null;(function(){
    function runner(){var ok=function(){},er=function(){};var api={withSuccessHandler:function(f){ok=f;return api;},withFailureHandler:function(f){er=f;return api;},
      getConfig:function(){ok(window.__loadCfg);},getSheetNames:function(){ok([]);},getSheetHeaders:function(){ok([]);},getCampaignSamples:function(){ok([]);},
      autoDetectSource:function(){ok(null);},saveConfig:function(){ok(true);},checkLicense:function(){ok({skipped:true});},getUpdateInfo:function(){ok({updateAvailable:false});},
      hasAISettings:function(){ok(false);},showDashboard:function(){},showAISettings:function(){},aiClassifyGoals:function(){ok({});}};return api;}
    Object.defineProperty(window.google.script,'run',{get:runner});
    window.addEventListener('error',function(e){window.__err=e.message;});})();</script>`;
  let sHtml = sideHtml.replace(/<\?!=\s*include\('js_shared'\)\s*\?>/, sharedHtml)
    .replace(/<\?!=\s*include\('styles_shared'\)\s*\?>/, stylesHtml);
  sHtml = sHtml.replace(/<head>/i, '<head>' + sideStub).replace(/<\/body>/i, verify + '</body>');
  const sdom = dumpDom(sHtml);
  const rm = sdom.match(/id="__r">([\s\S]*?)<\/div>/);
  const r = rm ? JSON.parse(rm[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')) : {err: 'no result node'};
  check('wizard: no JS error', !r.err, r.err);
  check('wizard: products+marketplace -> marketplace', r.s && r.s.picked === 'marketplace', r.s && r.s.picked);
  check('apply: seeds funnels off, productTable on', r.s && r.s.afterApply && r.s.afterApply.funnels === false && r.s.afterApply.productTable === true, r.s && r.s.afterApply);
  check('collect: display.sections captured', r.s && r.s.cs && r.s.cs.funnels === false, r.s && r.s.cs);
  check('load: restores vertical b2b + ai=false', r.s && r.s.lv === 'b2b' && r.s.lai === false, r.s);
  check('preset details: wizard shows focus chart', r.s && r.s.wizHasFocus === true, r.s && r.s.wizHasFocus);
  check('preset details: Display tab shows details', r.s && r.s.detailsShown === true, r.s && r.s.detailsShown);
  check('collect: comparePrevious captured', r.s && r.s.cprev === true, r.s && r.s.cprev);
  check('sections: console keys present (alerts/dataEntry/platformCards)', r.s && r.s.hasNewKeys === true, r.s && r.s.hasNewKeys);
  check('collect: console section keys round-trip', r.s && r.s.newKeysCollected === true, r.s && r.s.newKeysCollected);
}

try { fs.rmSync(TMP, {recursive: true, force: true}); } catch (e) { /* ignore */ }

if (failures) {
  console.error('\n' + failures + ' FAILURE(S)');
  process.exit(1);
}
if (skippedBrowserChecks && !process.env.ALLOW_UI_SKIP) {
  console.error('\nPart A passed, but the browser checks did not run. Not reporting success.');
  process.exit(2);
}
console.log('\n' + (skippedBrowserChecks
  ? 'Part A passed. Browser checks skipped (ALLOW_UI_SKIP set).'
  : 'All UI checks passed.'));
process.exit(0);
