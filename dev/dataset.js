// Dev-only: the canonical rich sample dataset. One deterministic generator used
// by both dev/make_sample_xlsx.js (the shippable workbook) and dev/seed_sheet.js
// (writes the same tabs into a live Google Sheet via the Maton gateway).
//
// The data is broad on purpose so every industry template fills with real-looking
// numbers: ads across Google/Meta/TikTok/LinkedIn/Shopee plus YouTube organic,
// goal variety (Install, Purchase, Reach, Views, Clicks, Lead, Login), Appsflyer
// MMP with full retention cohorts, GA4 web sessions and leads, and a store tab
// with many beauty SKUs across six categories. Headers match the auto-detect
// patterns in DataService.gs so a buyer needs zero mapping.
//
// Deterministic: mulberry32 RNG + a fixed date anchor, so output is stable across
// runs (no Date.now / Math.random).
'use strict';

function build(opts) {
  opts = opts || {};
  var DAYS = opts.days || 90;

  function rng(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  var rnd = rng(20260601);
  var n = function (base, spread) { return Math.round(base * (0.7 + rnd() * spread)); };

  var anchor = new Date(2026, 6, 20); // 2026-07-20
  var dates = [];
  for (var i = DAYS - 1; i >= 0; i--) dates.push(new Date(anchor.getTime() - i * 86400000));
  var p2 = function (x) { return String(x).padStart(2, '0'); };
  var iso = function (d) { return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()); };
  var dmy = function (d) { return p2(d.getDate()) + '/' + p2(d.getMonth() + 1) + '/' + d.getFullYear(); };

  // Campaign names follow the taught convention:
  // Year_Brand_Product_Platform_Placement_Objective_Audience_Goal_KPI_Strategy
  var CAMPS = {
    Google: [
      '2026_DBD_App_Google_UAC_Install_AllUsers_Install_CPI_Prospecting',
      '2026_DBD_Shop_Google_Search_Purchase_Brand_Purchase_CPP_Prospecting',
      '2026_DBD_Shop_Google_PMax_Clicks_Generic_Clicks_CPC_Prospecting',
      '2026_DBD_Lead_Google_Search_Lead_HighIntent_Lead_CPL_Prospecting'
    ],
    Meta: [
      '2026_DBD_App_Meta_Feed_Install_Lookalike_Install_CPI_Prospecting',
      '2026_DBD_Brand_Meta_Reels_Reach_Broad_Reach_CPM_Prospecting',
      '2026_DBD_Shop_Meta_Feed_Purchase_Retarget_Purchase_CPP_Retargeting',
      '2026_DBD_Chat_Meta_Feed_Message_Broad_Clicks_CPC_Prospecting',
      '2026_DBD_App_Meta_Feed_Retention_Existing_Login_CPA_Retargeting'
    ],
    TikTok: [
      '2026_DBD_App_TikTok_InFeed_Install_Broad_Install_CPI_Prospecting',
      '2026_DBD_Brand_TikTok_TopView_Views_Broad_Views_CPV_Prospecting',
      '2026_DBD_Shop_TikTok_Shop_Purchase_Broad_Purchase_CPP_LiveSelling'
    ],
    LinkedIn: [
      '2026_DBD_SaaS_LinkedIn_Sponsored_Leads_JobTitle_Lead_CPL_Prospecting'
    ],
    Shopee: [
      '2026_DBD_Shop_Shopee_Search_Purchase_Intent_Purchase_CPP_Prospecting',
      '2026_DBD_Shop_Shopee_Discovery_Clicks_Broad_Clicks_CPC_Prospecting'
    ],
    YouTube: [
      '2026_DBD_Brand_YouTube_Organic_Views_Subscribers_Views_Organic_Content',
      '2026_DBD_Creator_YouTube_Organic_Views_Fans_Views_Organic_Content'
    ]
  };
  var ALL = [].concat(CAMPS.Google, CAMPS.Meta, CAMPS.TikTok, CAMPS.LinkedIn, CAMPS.Shopee, CAMPS.YouTube);

  function aoa(header, rowsFn) {
    var out = [header];
    dates.forEach(function (d) { rowsFn(d, out); });
    return out;
  }

  var tabs = {};

  // Google Ads: generic Conversions column, routed by campaign goal downstream.
  tabs['Daily Google Ads'] = aoa(
    ['Date', 'Campaign name', 'Ad group name', 'Cost', 'Impressions', 'Engagements', 'Clicks', 'Video views', 'Conversions'],
    function (d, out) {
      CAMPS.Google.forEach(function (c, ci) {
        var impr = n(40000 + ci * 12000, 0.8);
        var clicks = Math.round(impr * (0.01 + rnd() * 0.03));
        out.push([iso(d), c, 'AG-' + (ci + 1), n(900000, 0.7), impr, n(impr * 0.02, 0.5), clicks, n(impr * 0.05, 0.6), Math.round(clicks * (0.05 + rnd() * 0.15))]);
      });
    });

  // Carries the lead-gen result columns as well as the app ones. A Meta export
  // spreads one campaign's outcome over several columns and calls none of them
  // "Conversions", which is the shape that used to report zero results.
  tabs['Daily Meta Ads'] = aoa(
    ['Date', 'Campaign name', 'Ad set name', 'Cost', 'Reach', 'Impressions', 'Frequency',
     'Post engagements', 'Link clicks', 'Landing page views', 'ThruPlay actions',
     'Mobile app installs', 'Mobile app purchases',
     'Website leads', 'Website contacts', 'Messaging conversations started'],
    function (d, out) {
      CAMPS.Meta.forEach(function (c, ci) {
        var impr = n(90000 + ci * 15000, 0.8);
        var isApp = /_App_/.test(c);
        var clicks = n(impr * 0.008, 0.6);
        out.push([iso(d), c, 'AS-' + (ci + 1), n(1200000, 0.7), Math.round(impr * 0.75), impr,
          Math.round((1.1 + rnd() * 0.6) * 100) / 100, n(impr * 0.04, 0.5), clicks,
          Math.round(clicks * (0.3 + rnd() * 0.3)),
          n(impr * 0.06, 0.5), isApp ? n(120, 0.9) : 0, isApp ? n(40, 1.2) : 0,
          isApp ? 0 : n(9, 1.1), isApp ? 0 : n(4, 1.2), isApp ? 0 : n(3, 1.3)]);
      });
    });

  tabs['Daily TikTok Ads'] = aoa(
    ['Date', 'Campaign name', 'Ad group name', 'Cost', 'Reach', 'Impressions', 'Frequency', 'Clicks', '15-second video views (focused view)', 'Paid likes', 'App installs', 'Purchase events', 'Engagements'],
    function (d, out) {
      CAMPS.TikTok.forEach(function (c, ci) {
        var impr = n(60000 + ci * 25000, 0.9);
        var isApp = /_App_/.test(c);
        var isShop = /_Shop_/.test(c);
        out.push([iso(d), c, 'AG-TT-' + (ci + 1), n(800000, 0.8), Math.round(impr * 0.7), impr,
          Math.round((1.2 + rnd() * 0.5) * 100) / 100, n(impr * 0.015, 0.6), n(impr * 0.08, 0.5),
          n(impr * 0.005, 0.8), isApp ? n(180, 0.9) : 0, isShop ? n(60, 1.1) : 0, n(impr * 0.09, 0.5)]);
      });
    });

  // LinkedIn Ads: distinct headers (Total Spent) prove the platform expansion.
  tabs['Daily LinkedIn Ads'] = aoa(
    ['Date', 'Campaign name', 'Total Spent', 'Impressions', 'Clicks', 'Leads'],
    function (d, out) {
      CAMPS.LinkedIn.forEach(function (c) {
        var impr = n(12000, 0.8);
        out.push([iso(d), c, n(600000, 0.7), impr, n(impr * 0.006, 0.6), n(9, 1.3)]);
      });
    });

  // Shopee Ads (marketplace paid search): plain ads shape, feeds store ROAS.
  tabs['Daily Shopee Ads'] = aoa(
    ['Date', 'Campaign name', 'Cost', 'Impressions', 'Clicks', 'Conversions'],
    function (d, out) {
      CAMPS.Shopee.forEach(function (c, ci) {
        var impr = n(30000 + ci * 8000, 0.9);
        var clicks = Math.round(impr * (0.02 + rnd() * 0.03));
        out.push([iso(d), c, n(450000, 0.7), impr, clicks, Math.round(clicks * (0.08 + rnd() * 0.12))]);
      });
    });

  // YouTube organic: no cost column, only reach/engagement metrics.
  tabs['Daily YouTube Organic'] = aoa(
    ['Date', 'Campaign name', 'Views', 'Watch time (hours)', 'Subscribers', 'Likes'],
    function (d, out) {
      CAMPS.YouTube.forEach(function (c) {
        var views = n(8000, 1.1);
        out.push([iso(d), c, views, n(views * 0.05, 0.6), n(30, 1.4), n(views * 0.03, 0.7)]);
      });
    });

  // GA4: long format, one row per event. Purchases double as leads for the
  // lead/SaaS campaigns so B2B and lead-gen templates fill.
  var ga = [['Date', 'Session campaign name', 'Event name', 'Sessions', 'New users', 'Purchases']];
  dates.forEach(function (d) {
    ALL.forEach(function (c) {
      if (/YouTube/.test(c)) return; // organic has no paid session campaign rows
      if (rnd() < 0.3) return;
      var isLead = /_Lead_|_SaaS_/.test(c);
      var sessions = n(isLead ? 260 : 520, 0.9);
      ga.push([iso(d), c, 'session_start', sessions, n(sessions * 0.6, 0.9),
        isLead ? n(14, 1.2) : n(8, 1.5)]);
    });
  });
  tabs['Daily GA4'] = ga;

  // Appsflyer: DD/MM/YYYY dates on purpose, to exercise date handling. Full
  // retention cohorts (0/7/14/21/28) so the User Retention section fills.
  var af = [['Date', 'Campaign', 'Sessions ltv days cumulative appsflyer', 'Installs appsflyer', 'Revenue ltv days cumulative appsflyer', 'Count ltv days cumulative appsflyer purchase', 'DAU/MAU activity days appsflyer', 'Unique users 0 days on-period appsflyer', 'Unique users 7 days on-period appsflyer', 'Unique users 14 days on-period appsflyer', 'Unique users 21 days on-period appsflyer', 'Unique users 28 days on-period appsflyer', 'Total attributions appsflyer', 'Uninstalls ltv days cumulative appsflyer']];
  var appCamps = ALL.filter(function (c) { return /_App_/.test(c); });
  dates.forEach(function (d) {
    appCamps.forEach(function (c) {
      var installs = n(150, 0.9);
      af.push([dmy(d), c, n(installs * 12, 0.6), installs, n(installs * 22000, 0.8),
        n(installs * 0.4, 1.0), Math.round((10 + rnd() * 12) * 100) / 100,
        installs,
        Math.round(installs * (0.12 + rnd() * 0.06)),
        Math.round(installs * (0.08 + rnd() * 0.04)),
        Math.round(installs * (0.06 + rnd() * 0.03)),
        Math.round(installs * (0.05 + rnd() * 0.03)),
        installs, Math.round(installs * (0.1 + rnd() * 0.15))]);
    });
  });
  tabs['Daily Appsflyer'] = af;

  // Store (commerce): 14 beauty SKUs across 6 categories. Some rows carry a UTM
  // campaign that joins back to ads; some are organic/direct (blank campaign).
  var PRODUCTS = [
    ['Facial Serum 30ml', 'Skincare'], ['Sunscreen SPF50 PA++++', 'Skincare'], ['Hydrating Toner 200ml', 'Skincare'],
    ['Matte Lip Cream Ruby', 'Makeup'], ['Cushion Foundation N02', 'Makeup'], ['Brow Pencil Dark', 'Makeup'],
    ['Anti-Frizz Shampoo', 'Haircare'], ['Argan Hair Oil 50ml', 'Haircare'],
    ['Eau de Parfum Bloom 50ml', 'Fragrance'], ['Body Mist Citrus', 'Fragrance'],
    ['Ionic Hair Dryer', 'Tools'], ['Facial Roller Jade', 'Tools'],
    ['Glow Starter Kit', 'Bundles'], ['Travel Beauty Bundle', 'Bundles']
  ];
  var shopCamps = ALL.filter(function (c) { return /_Shop_/.test(c); });
  var store = [['Date', 'UTM Campaign', 'Product', 'Category', 'Orders', 'Units', 'Total Sales']];
  dates.forEach(function (d) {
    PRODUCTS.forEach(function (pr, pi) {
      var camp = rnd() < 0.65 ? shopCamps[Math.floor(rnd() * shopCamps.length)] : '';
      var orders = n(12 + pi, 1.2);
      var unitPrice = 55000 + pi * 12000;
      store.push([iso(d), camp, pr[0], pr[1], orders, Math.round(orders * (1 + rnd())), n(orders * unitPrice / 10000, 0.6) * 10000]);
    });
  });
  tabs['Store Sales'] = store;

  // --- Report-style breakdown tabs (age, gender, geo, device, placement, creative) ---
  // Each tab is one dimension + metrics, the shape ad platforms export. 30 recent days.
  var bdDates = dates.slice(-30);
  // values is either a flat list of dimension values, or, when opts.subHeader is
  // set, a list of [subValue, dimValue] pairs. The pair form is the shape Meta
  // exports for platform and placement together, which is what the Platform Mix
  // section reads.
  function breakdownTab(dimHeader, values, opts) {
    opts = opts || {};
    var header = ['Date'];
    if (opts.campaign) header.push('Campaign name');
    if (opts.subHeader) header.push(opts.subHeader);
    header = header.concat([dimHeader, 'Cost', 'Impressions', 'Reach', 'Clicks',
      'Post engagements', 'Conversions', 'Revenue']);
    var out = [header];
    bdDates.forEach(function (d) {
      values.forEach(function (v, vi) {
        var impr = n(9000 - vi * 700, 0.9);
        var reach = Math.round(impr / (1.05 + rnd() * 0.25));
        var clicks = Math.round(impr * (0.01 + rnd() * 0.03));
        var eng = Math.round(clicks * (1.5 + rnd() * 3));
        var conv = Math.round(clicks * (0.03 + rnd() * 0.08));
        var row = [iso(d)];
        if (opts.campaign) row.push(opts.campaign[vi % opts.campaign.length]);
        if (opts.subHeader) { row.push(v[0]); row.push(v[1]); }
        else row.push(v);
        row.push(n(120000 - vi * 8000, 0.7), impr, reach, clicks, eng, conv,
          opts.noRevenue ? '' : n(conv * 90000, 0.6));
        out.push(row);
      });
    });
    return out;
  }
  // Two dimensions in one tab, the shape that used to lose its second dimension
  // entirely. Age is first in header order, so Gender was the one dropped.
  function twoDimTab(headerA, headerB, pairs) {
    var out = [['Date', headerA, headerB, 'Cost', 'Impressions', 'Reach', 'Clicks',
      'Post engagements', 'Conversions', 'Revenue']];
    bdDates.forEach(function (d) {
      pairs.forEach(function (p, pi) {
        var impr = n(7000 - pi * 400, 0.9);
        var reach = Math.round(impr / (1.05 + rnd() * 0.25));
        var clicks = Math.round(impr * (0.01 + rnd() * 0.03));
        var eng = Math.round(clicks * (1.5 + rnd() * 3));
        var conv = Math.round(clicks * (0.03 + rnd() * 0.08));
        out.push([iso(d), p[0], p[1], n(90000 - pi * 5000, 0.7), impr, reach, clicks,
          eng, conv, n(conv * 90000, 0.6)]);
      });
    });
    return out;
  }
  tabs['Audience Age'] = breakdownTab('Age', ['18-24', '25-34', '35-44', '45-54', '55-64', '65+']);
  tabs['Audience Gender'] = breakdownTab('Gender', ['Female', 'Male', 'Unknown']);
  tabs['Device Breakdown'] = breakdownTab('Device', ['Android', 'iOS', 'Desktop', 'Mobile Web']);
  tabs['Placement Breakdown'] = breakdownTab('Placement', ['Feed', 'Stories', 'Reels', 'Search', 'Explore']);
  // Geo: Indonesia provinces (match the bundled map) plus two countries that fall
  // to the table-only path, so the "X of Y on map" note is visible.
  tabs['Geo Region'] = breakdownTab('Region',
    ['Jawa Barat', 'DKI Jakarta', 'Jawa Timur', 'Jawa Tengah', 'Bali', 'Sumatera Utara', 'Banten', 'Singapore', 'Malaysia']);
  tabs['Creative Report'] = breakdownTab('Ad name',
    ['Serum Hero 15s', 'Sunscreen UGC', 'Bundle Promo Static', 'Lip Cream Demo', 'Live Selling Cut'],
    {campaign: ['2026_DBD_Shop_Meta_Feed_Purchase_Retarget_Purchase_CPP_Retargeting', '2026_DBD_Shop_TikTok_Shop_Purchase_Broad_Purchase_CPP_LiveSelling']});
  // Placement nested under platform: what the Platform Mix cards read.
  tabs['Platform Placement'] = breakdownTab('Placement', [
    ['instagram', 'Feed'], ['instagram', 'Instagram Stories'], ['instagram', 'Instagram Reels'],
    ['instagram', 'Explore home'], ['facebook', 'Feed'], ['facebook', 'Facebook Reels'],
    ['facebook', 'Facebook Stories']
  ], {subHeader: 'Platform'});
  // Age and gender in one tab, in Bahasa Indonesia, covering both the
  // two-dimensions-per-tab case and the non-English header case at once.
  tabs['Demografi'] = twoDimTab('Umur', 'Jenis Kelamin', [
    ['18-24', 'Perempuan'], ['18-24', 'Laki-laki'], ['25-34', 'Perempuan'], ['25-34', 'Laki-laki'],
    ['35-44', 'Perempuan'], ['35-44', 'Laki-laki'], ['45-54', 'Perempuan'], ['55-64', 'Laki-laki'],
    ['65+', 'Perempuan'], ['65+', 'Tidak diketahui']
  ]);

  // Campaign grouping (label -> campaign).
  var grp = [['Campaign', 'Campaign Name']];
  ALL.forEach(function (c) {
    var label = /_App_/.test(c) ? 'App growth'
      : /_Shop_/.test(c) ? 'Shop sales'
      : /_Lead_|_SaaS_/.test(c) ? 'Lead generation'
      : /_Chat_/.test(c) ? 'Chat commerce'
      : /YouTube/.test(c) ? 'Organic'
      : 'Brand awareness';
    grp.push([label, c]);
  });
  tabs['Campaign Grouping'] = grp;

  var order = ['Daily Google Ads', 'Daily Meta Ads', 'Daily TikTok Ads', 'Daily LinkedIn Ads',
    'Daily Shopee Ads', 'Daily YouTube Organic', 'Daily GA4', 'Daily Appsflyer',
    'Store Sales', 'Audience Age', 'Audience Gender', 'Device Breakdown', 'Placement Breakdown',
    'Geo Region', 'Creative Report', 'Campaign Grouping'];

  return {order: order, tabs: tabs};
}

module.exports = {build: build};
