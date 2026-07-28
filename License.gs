// Databridge Dash - optional license check (Gumroad).
//
// Honest scope: this is a nudge against casual re-sharing, not copy protection.
// Buyers receive the full script and can remove this file. Leave
// GUMROAD_PRODUCT_ID empty to disable the check entirely (default for dev).

var GUMROAD_PRODUCT_ID = ''; // set to your Gumroad product id before selling
var LICENSE_PROP = 'biutydash_license';
var LICENSE_CACHE_DAYS = 7;

// Called by the dashboard on load. Never blocks: fails open on any error.
function checkLicense() {
  if (!GUMROAD_PRODUCT_ID) return {ok: true, skipped: true};
  var raw = null;
  try {
    // This sat outside the try: on a storage permission error it threw, and the
    // dashboard's caller has no failure handler, so the failure was invisible.
    raw = PropertiesService.getDocumentProperties().getProperty(LICENSE_PROP);
  } catch (e) {
    return {ok: true, skipped: true, message: 'License state unreadable; continuing. ' + (e.message || '')};
  }
  var state = null;
  // A corrupt value reads as "no key yet" on purpose: fail open, never lock out.
  try { state = raw ? JSON.parse(raw) : null; } catch (e2) { state = null; }

  if (!state || !state.key) {
    return {ok: false, message: 'This copy has no license key yet.'};
  }
  // Recently verified: trust the cache to avoid a network call per open.
  if (state.verifiedAt && (Date.now() - state.verifiedAt) < LICENSE_CACHE_DAYS * 86400000) {
    return {ok: true};
  }
  return verifyLicenseKey(state.key);
}

// Saves a key after verifying it. Returns {ok, message}.
function saveLicenseKey(key) {
  key = String(key || '').trim();
  if (!key) return {ok: false, message: 'Enter the license key from your purchase receipt.'};
  var result = verifyLicenseKey(key);
  if (result.ok) {
    try {
      PropertiesService.getDocumentProperties().setProperty(LICENSE_PROP,
        JSON.stringify({key: key, verifiedAt: Date.now()}));
    } catch (e) {
      throw wrapStorageError_(e); // defined in ConfigService.gs
    }
  }
  return result;
}

function verifyLicenseKey(key) {
  if (!GUMROAD_PRODUCT_ID) return {ok: true, skipped: true};
  try {
    var response = UrlFetchApp.fetch('https://api.gumroad.com/v2/licenses/verify', {
      method: 'post',
      payload: {product_id: GUMROAD_PRODUCT_ID, license_key: key, increment_uses_count: 'false'},
      muteHttpExceptions: true
    });
    var json = JSON.parse(response.getContentText());
    if (json.success) {
      var p = json.purchase || {};
      if (p.refunded || p.chargebacked) {
        return {ok: false, message: 'This license key belongs to a refunded purchase.'};
      }
      PropertiesService.getDocumentProperties().setProperty(LICENSE_PROP,
        JSON.stringify({key: key, verifiedAt: Date.now()}));
      return {ok: true};
    }
    return {ok: false, message: 'Gumroad did not recognize this license key. Check for typos.'};
  } catch (e) {
    // Fail open: a network hiccup must never lock a paying customer out.
    return {ok: true, offline: true};
  }
}
