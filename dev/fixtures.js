// Dev-only fixtures shaped exactly like the 6 dataset tabs
// ("Daily Performance Data SM"-style). Not copied to Apps Script.
(function(root) {
  'use strict';

  // Campaign names exercise the naming convention + campaignKey join quirks:
  // trailing "_", trailing "/127770" rate tokens, TikTok vs Tiktok casing.
  var C_G_INSTALL = '2026_Brand_App_Google_UAC_Install_Apps_Install_CPI_Prospecting_';
  var C_G_CLICKS  = '2026_Brand_Web_Google_SEM_Clicks_5G_Clicks_CPC_Prospecting_Dentsu/127770';
  var C_M_REACH   = '2026_Brand_App_Meta_Meta_Reach_National_Reach_CPM_Prospecting_';
  var C_T_PURCH   = '2026_Brand_App_TikTok_Tiktok_Purchase_Apps_Purchase_CPP_Retargeting_';
  var C_G_WEBPUR  = '2026_Brand_Web_Google_SEM_Purchase_AON_Purchase_CPP_Prospecting_';

  // Google tab: ISO string dates, generic Conversions column.
  var GOOGLE = {
    headers: ['Date', 'Campaign name', 'Ad group name', 'Cost', 'Impressions', 'Engagements', 'Clicks', 'Video views', 'Conversions'],
    rows: [
      ['2026-06-01', C_G_INSTALL, 'AG-Install-1', 100000, 50000, 200, 1500, 300, 120],
      ['2026-06-02', C_G_INSTALL, 'AG-Install-1', 150000, 60000, 250, 1800, 350, 180],
      ['2026-06-01', C_G_CLICKS,  'AG-Clicks-1',  80000, 20000, 100, 2400, 0, 0],
      ['2026-06-02', C_G_CLICKS,  'AG-Clicks-1',  90000, 22000, 110, 2600, 0, 0],
      ['2026-06-02', C_G_WEBPUR,  'AG-Purch-1',   50000, 10000, 40, 800, 0, 25]
    ]
  };

  // Meta tab: real Date objects (Apps Script getValues() returns Dates).
  var META = {
    headers: ['Date', 'Campaign name', 'Ad set name', 'Cost', 'Reach', 'Impressions', 'Frequency', 'Post engagements', 'Link clicks', 'ThruPlay actions', 'Mobile app installs', 'Mobile app purchases'],
    rows: [
      [new Date(2026, 5, 1), C_M_REACH, 'AS-Reach-JABO', 200000, 90000, 120000, 1.3, 5000, 900, 8000, 50, 20],
      [new Date(2026, 5, 2), C_M_REACH, 'AS-Reach-JABO', 220000, 95000, 130000, 1.4, 5500, 950, 8500, 60, 30]
    ]
  };

  // TikTok tab: comma-formatted number strings.
  var TIKTOK = {
    headers: ['Date', 'Campaign name', 'Ad group name', 'Cost', 'Reach', 'Impressions', 'Frequency', 'Clicks', '15-second video views (focused view)', 'Profile visits', 'Paid comments', 'Paid likes', 'Paid shares', 'Paid follows', 'Clicks (All)', 'Sound clicks', 'Use sound button clicks', 'Duet clicks', 'Stitch clicks', '2-second video views', 'App installs', 'Purchase events', 'Engagements'],
    rows: [
      ['2026-06-01', C_T_PURCH, 'AG-TT-1', '125,000', '30,000.00', '40,000', 1.2, '2,000', '3,500', 10, 2, 50, 4, 8, '2,300', 0, 0, 0, 0, '9,000', 40, 90, '4,200'],
      ['2026-06-02', C_T_PURCH, 'AG-TT-1', '175,000', '35,000.00', '45,000', 1.25, '2,500', '4,000', 12, 3, 60, 5, 9, '2,800', 0, 0, 0, 0, '9,500', 60, 110, '4,800']
    ]
  };

  // GA4 tab: long format (one row per event). Session campaign name matches ads names.
  var GA4 = {
    headers: ['Date', 'Session campaign name', 'Event name', 'Sessions', 'New users', 'Key event count for paymentOutcomeDOB_page_load', 'Purchases'],
    rows: [
      ['2026-06-01', C_G_CLICKS, 'session_start', 500, 300, 0, 0],
      ['2026-06-01', C_G_CLICKS, '10%Scroll', 480, 0, 0, 0],
      ['2026-06-02', C_G_CLICKS, 'session_start', 600, 350, 0, 4],
      ['2026-06-02', C_G_WEBPUR, 'session_start', 200, 120, 3, 6],
      ['2026-06-02', '(direct)', 'session_start', 1000, 700, 0, 1]
    ]
  };

  // Appsflyer tab: DD/MM/YYYY dates, comma numbers, blanks, '-', percent strings.
  // Campaign names differ from ads by trailing "_" / "TikTok" casing -> campaignKey join.
  var APPSFLYER = {
    headers: ['Date', 'Campaign', 'Sessions ltv days cumulative appsflyer', 'Installs appsflyer', 'Revenue ltv days cumulative appsflyer', 'Count ltv days cumulative appsflyer paymentOutcomeDOB_page_load', 'Count ltv days cumulative appsflyer sts_fulfillment_service_success', 'Clicks', 'Impressions', 'Cost', 'ROAS ltv days cumulative appsflyer', 'ARPU ltv days cumulative appsflyer', 'ARPU activity days cumulative appsflyer', 'DAU/MAU activity days appsflyer', 'Unique users 0 days on-period appsflyer', 'Unique users 7 days on-period appsflyer', 'Unique users 14 days on-period appsflyer', 'Unique users 21 days on-period appsflyer', 'Unique users 28 days on-period appsflyer', 'Total attributions appsflyer', 'Uninstalls ltv days cumulative appsflyer'],
    rows: [
      ['01/06/2026', '2026_Brand_App_Google_UAC_Install_Apps_Install_CPI_Prospecting', '1,548', 105, '2,120,910', 10, 5, '', '', '', '', '20,199', '', '12.31%', 105, 15, 9, 7, 6, 105, 27],
      ['02/06/2026', '2026_Brand_App_Google_UAC_Install_Apps_Install_CPI_Prospecting', '1,800', 140, '2,500,000', 12, 8, '', '', '', '', '19,000', '', '13.10%', 140, 20, 12, 9, 8, 140, 30],
      ['02/06/2026', '2026_Brand_App_Tiktok_Tiktok_Purchase_Apps_Purchase_CPP_Retargeting_', '900', 30, '5,000,000', 200, 100, '', '', '', '', '25,000', '', '-', 30, 5, 3, 2, 2, 30, 4]
    ]
  };

  // Store tab (commerce): UTM campaign joins to ads names; one row unattributed.
  var STORE = {
    headers: ['Date', 'UTM Campaign', 'Product', 'Category', 'Orders', 'Units', 'Total Sales'],
    rows: [
      ['2026-06-01', C_G_CLICKS, 'Starter Pack 10GB', 'Data Plans', 12, 14, '1,140,000'],
      ['2026-06-02', C_G_CLICKS, 'Starter Pack 10GB', 'Data Plans', 18, 20, '1,710,000'],
      ['2026-06-02', C_G_WEBPUR, 'Router 5G Home', 'Hardware', 3, 3, '2,850,000'],
      ['2026-06-02', '', 'Top-up Voucher 50K', 'Vouchers', 40, 40, '2,000,000']
    ]
  };

  var GROUPING = {
    headers: ['Campaign', 'Campaign Name'],
    rows: [
      ['App June 2026', C_G_INSTALL],
      ['App June 2026', C_M_REACH],
      ['App June 2026', C_T_PURCH],
      ['Web June 2026', C_G_CLICKS],
      ['Web June 2026', C_G_WEBPUR]
    ]
  };

  var FIXTURE_SHEETS = {
    'Google': GOOGLE,
    'Meta': META,
    'TikTok': TIKTOK,
    'GA4': GA4,
    'Appsflyer': APPSFLYER,
    'Store': STORE,
    'Grouping': GROUPING
  };

  var FIXTURE_EXTRA = {
    naming: {
      delimiter: '_',
      dimensions: [{position: 3, name: 'Product'}],
      goalRules: [
        {pattern: 'Purchase', goal: 'Purchase'},
        {pattern: 'Log In|Login', goal: 'Login'},
        {pattern: 'Install|CPI', goal: 'Install'},
        {pattern: 'Click|CPC', goal: 'Clicks'},
        {pattern: 'View|CPV', goal: 'Views'},
        {pattern: 'Reach|CPM', goal: 'Reach'}
      ]
    },
    customMetrics: [
      {key: 'custom_cpi', label: 'Custom CPI', formula: 'cost/mmp_installs', format: 'currency'},
      {key: 'ctr2', label: 'CTR (custom)', formula: 'clicks/impressions*100', format: 'percent'}
    ],
    display: {
      brandName: 'Fixture Dash', accentColor: '', currency: 'Rp', locale: 'id-ID',
      defaultDatePreset: 'all', visibleKpis: {}, appFunnel: [], webFunnel: [],
      vertical: 'app', labels: {}
    }
  };

  var api = {FIXTURE_SHEETS: FIXTURE_SHEETS, FIXTURE_EXTRA: FIXTURE_EXTRA};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FIXTURES = api;
})(typeof window !== 'undefined' ? window : globalThis);
