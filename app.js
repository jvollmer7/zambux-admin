/* Zambux Admin (web). Plain JavaScript, no build step.
   - Real mode: signs in with an admin account and calls the admin-only database functions.
   - Sample mode (add ?demo=1 to the address): fake data for looking at the layout. It never touches the database. */
(function () {
  'use strict';

  var DEMO = /[?&]demo=1/.test(location.search);
  var GOAL_HOURS = 48;
  var METHODS = [
    ['phone_callback', 'Phone call back'], ['public_listing', 'Public listing matches'], ['domain_email', 'Email on the business domain'],
    ['storefront_photo', 'Storefront photo'], ['documents', 'Documents'], ['in_person', 'Seen in person'], ['postcard', 'Postcard'], ['other', 'Other']
  ];
  var VERTICALS = { food_drink: 'Food & Drink' };

  // ---------- small helpers ----------
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function money(cents) { var d = (cents || 0) / 100; return '$' + d.toLocaleString('en-US', { minimumFractionDigits: d % 1 ? 2 : 0, maximumFractionDigits: 2 }); }
  function num(n) { return (n || 0).toLocaleString('en-US'); }
  function vname(v) { return VERTICALS[v] || String(v || '').replace(/_/g, ' ').replace(/\b\w/g, function (c) { return c.toUpperCase(); }); }
  function hoursText(h) { if (h == null) return ''; if (h < 1) return 'under 1 hour'; if (h < 48) return h + ' hour' + (h === 1 ? '' : 's'); var d = Math.round(h / 24); return d + ' day' + (d === 1 ? '' : 's'); }
  function dateText(iso) { if (!iso) return 'never'; return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }); }
  function friendly(e) {
    var t = (e && (e.message || e.code) ? e.message || e.code : String(e)).toLowerCase();
    if (t.indexOf('not_admin') >= 0) return 'This account is not an admin.';
    if (t.indexOf('admin_abuse_watch') >= 0) return 'The Watch list needs database script 059. Run it in Supabase, then open this page again.';
    if (t.indexOf('not_found_or_closed') >= 0) return 'That report was already closed.';
    if (t.indexOf('admin_metrics') >= 0) return 'The Metrics page needs database script 057. Run it in Supabase, then open this page again.';
    if (t.indexOf('evidence_required') >= 0 || t.indexOf('methods_required') >= 0) return 'Pick at least one thing you checked before approving.';
    if (t.indexOf('reason_required') >= 0) return 'Add a short reason first.';
    if (t.indexOf('profile_incomplete') >= 0) return 'This business has not finished its profile yet (logo, phone number and website). It can be approved once that is done.';
    if (t.indexOf('not_found_or_verified') >= 0) return 'That business is already approved or no longer exists.';
    if (t.indexOf('invalid login') >= 0) return 'That email and password do not match.';
    if (t.indexOf('failed to fetch') >= 0 || t.indexOf('network') >= 0) return "Can't reach Zambux. Check your connection.";
    return (e && e.message) || 'Something went wrong.';
  }
  var DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  function daysText(days) {
    var d = (days || []).slice().sort(function (a, b) { return a - b; }); if (d.length === 7) return 'Every day';
    var order = d.map(function (x) { return (x + 6) % 7; }).sort(function (a, b) { return a - b; }), runs = [];
    order.forEach(function (x) { var last = runs[runs.length - 1]; if (last && last[last.length - 1] + 1 === x) last.push(x); else runs.push([x]); });
    return runs.map(function (r) { return r.length >= 3 ? DAY_SHORT[(r[0] + 1) % 7] + ' to ' + DAY_SHORT[(r[r.length - 1] + 1) % 7] : r.map(function (x) { return DAY_SHORT[(x + 1) % 7]; }).join(', '); }).join(', ');
  }
  function prettyTime(t) { var p = String(t || '0:0').split(':'), h = +p[0], m = +p[1], h12 = h % 12 === 0 ? 12 : h % 12; return h12 + (m ? ':' + (m < 10 ? '0' : '') + m : '') + (h < 12 ? ' am' : ' pm'); }
  var TABC_STATUS = {
    confirmed: 'Checked automatically against TABC: active, a permit type we accept, and the name and address match.',
    admin_confirmed: 'Confirmed by hand.',
    review: 'The automatic check found something that does not match. Compare TABC\'s record with the business, and confirm only if it is the same business.',
    inactive: 'TABC lists this permit as not active.',
    not_found: 'TABC has no record of this number.',
    rejected: 'Turned down by hand.',
    error: 'TABC could not be reached for the automatic check. Look it up on tabc.texas.gov (Public Inquiry) and confirm by hand.'
  };
  var $app = document.getElementById('app');
  var state = { user: null, overview: null, metrics: null, watch: null, list: null, waitlist: null, hh: null, permits: null, loading: false, error: null, drawer: null, notice: null };

  // ---------- data: real ----------
  var sb = null;
  var api = {
    overview: function () { return sb.rpc('admin_overview').then(unwrap); },
    list: function (f) {
      return sb.rpc('admin_list_businesses', {
        p_search: f.q || null, p_status: f.status, p_plan: f.plan, p_vertical: f.vertical, p_view: f.view,
        p_sort: f.sort, p_limit: f.size, p_offset: (f.page - 1) * f.size
      }).then(unwrap);
    },
    approve: function (id, methods, notes) { return sb.rpc('admin_log_verification', { p_business_id: id, p_action: 'approved', p_methods: methods, p_notes: notes || null }).then(unwrap); },
    unverify: function (id, reason) { return sb.rpc('admin_log_verification', { p_business_id: id, p_action: 'unverified', p_methods: [], p_notes: reason }).then(unwrap); },
    reject: function (id, reason) { return sb.rpc('admin_reject_business', { p_business_id: id, p_reason: reason }).then(unwrap); },
    setTier: function (id, tier) { return sb.rpc('admin_set_tier', { p_business_id: id, p_tier: tier }).then(unwrap); },
    waitlist: function () { return sb.rpc('admin_waitlist').then(unwrap); },
    pendingHH: function () { return sb.rpc('admin_pending_happy_hours').then(unwrap); },
    reviewHH: function (id, approve, note) { return sb.rpc('admin_review_happy_hour', { p_business_id: id, p_approve: approve, p_note: note || null }).then(unwrap); },
    tabc: function (id) { return sb.rpc('admin_business_tabc', { p_business_id: id }).then(unwrap); },
    setTabc: function (id, v) { return sb.rpc('admin_set_tabc_verified', { p_business_id: id, p_verified: v }).then(unwrap); },
    tabcQueue: function () { return sb.rpc('admin_tabc_queue').then(unwrap); },
    rejectTabc: function (id, note) { return sb.rpc('admin_reject_tabc', { p_business_id: id, p_note: note }).then(unwrap); },
    metrics: function (days) { return sb.rpc('admin_metrics', { p_days: days }).then(unwrap); },
    watch: function () { return sb.rpc('admin_abuse_watch').then(unwrap); },
    resolveReport: function (id, status, note) { return sb.rpc('admin_resolve_report', { p_report_id: id, p_status: status, p_note: note || null }).then(unwrap); }
  };
  function unwrap(res) { if (res.error) throw res.error; return res.data; }

  // ---------- data: sample (layout only) ----------
  var demoRows = null;
  function buildDemo() {
    var names = ['La Cantina', 'Smokehouse 512', 'Pie Society', 'Brunch Club', 'Corner Taqueria', 'Barton Springs Barbers', 'South Lamar Yoga', 'Hyde Park Bakery', 'East 6th Tattoo', 'Mueller Smoothies', 'Zilker Climbing Gym', 'Clarksville Hardware', 'Rainey Street Ramen', 'Domain Nails', 'Lakeline Pizza', 'Allandale Books', 'Cherrywood Coffee', 'Travis Heights Tacos'];
    var plans = ['free', 'free', 'starter', 'pro', 'free'];
    var rows = [], now = Date.now();
    for (var i = 0; i < 137; i++) {
      var pending = i < 6 || i % 23 === 0, name = names[i % names.length] + (i >= names.length ? ' ' + (Math.floor(i / names.length) + 1) : '');
      var hrs = pending ? (i < 6 ? [41, 30, 14, 9, 5, 2][i] : 3 + ((i * 7) % 40)) : null;
      var plan = pending ? 'free' : plans[i % plans.length];
      var deals = pending ? 0 : (i % 7 === 0 ? 0 : 3 + (i % 9)), grabs = deals * 5, red = Math.round(grabs * (0.6 + (i % 5) * 0.07));
      rows.push({
        id: 'demo-' + i, name: name, street: (100 + i * 7) + ' S Congress Ave', zip: ['78704', '78701', '78702', '78751'][i % 4], city: 'Austin',
        vertical: i % 6 === 0 ? 'fitness' : (i % 5 === 0 ? 'beauty_wellness' : 'food_drink'), categories: ['Tacos & Mexican'], verified: !pending, plan: plan, regulated_approved: false,
        created_at: new Date(now - (pending ? hrs * 3600e3 : (30 + i * 5) * 86400e3)).toISOString(),
        owner_email: i === 2 ? 'q8m3v2zk5t@privaterelay.appleid.com' : name.toLowerCase().replace(/[^a-z]/g, '').slice(0, 14) + '@example.com', deals_30d: deals, grabs_30d: grabs, redeemed_30d: red,
        last_deal_at: deals ? new Date(now - 86400e3 * (i % 20)).toISOString() : null, wants_plan: (i % 4 === 0 && plan === 'free') ? ['pro'] : [],
        profile_done: !(pending && i % 3 === 1), hh_status: pending ? 'none' : ['none', 'none', 'live', 'waiting', 'paused', 'sent_back', 'ended'][i % 7], mrr_cents: plan === 'pro' ? 12900 : plan === 'starter' ? 7900 : 0, show_up_pct: grabs ? Math.round(100 * red / Math.max(grabs - 1, 1)) : null, waiting_hours: hrs
      });
      var r = rows[rows.length - 1];
      if (plan !== 'free' && i % 11 !== 0) {
        var founding = i % 10 === 3, st = i % 17 === 0 ? 4 : i % 29 === 0 ? 3 : 1;
        r.sub = { product_id: 'com.zambux.Zambux.' + plan + (founding ? '.founding' : '.monthly'), tier: plan, status: st, auto_renew: i % 9 !== 0,
                  expires_at: new Date(now + 86400e3 * (3 + i % 27)).toISOString(), environment: 'Production', created_at: new Date(now - 86400e3 * (5 + i % 40)).toISOString() };
        r.paid_cents = st === 3 ? 0 : SUB_PRICE[r.sub.product_id];
        if (st === 3) { r.plan = 'free'; r.mrr_cents = 0; }
      } else { r.sub = null; r.paid_cents = 0; }
      r.comped = r.plan !== 'free' && !r.paid_cents;
    }
    return rows;
  }
  var SUB_PRICE = { 'com.zambux.Zambux.starter.monthly': 7900, 'com.zambux.Zambux.starter.founding': 4900, 'com.zambux.Zambux.pro.monthly': 12900, 'com.zambux.Zambux.pro.founding': 9900 };
  function demoFilter(f) {
    var r = demoRows.filter(function (b) {
      if (f.status === 'approved' && !b.verified) return false;
      if (f.status === 'pending' && b.verified) return false;
      if (f.plan !== 'all' && b.plan !== f.plan) return false;
      if (f.vertical !== 'all' && b.vertical !== f.vertical) return false;
      if (f.view === 'pending' && b.verified) return false;
      if (f.view === 'waiting_24h' && !(!b.verified && b.waiting_hours >= 24)) return false;
      if (f.view === 'wants_plan' && !b.wants_plan.length) return false;
      if (f.view === 'dormant_30d' && !(b.verified && b.deals_30d === 0)) return false;
      if (f.view === 'paying' && !b.paid_cents) return false;
      if (f.view === 'payment_problem' && !(b.sub && (b.sub.status === 3 || b.sub.status === 4))) return false;
      if (f.view === 'ending' && !(b.sub && (b.sub.status === 1 || b.sub.status === 4) && b.sub.auto_renew === false)) return false;
      if (f.view === 'comped' && !b.comped) return false;
      if (f.q) { var q = f.q.toLowerCase(); if (!(b.name.toLowerCase().indexOf(q) >= 0 || b.owner_email.indexOf(q) >= 0 || b.street.toLowerCase().indexOf(q) >= 0 || b.zip.indexOf(q) === 0)) return false; }
      return true;
    });
    r.sort(function (a, b) {
      if (f.sort === 'name') return a.name.localeCompare(b.name);
      if (f.sort === 'oldest') return new Date(a.created_at) - new Date(b.created_at);
      if (f.sort === 'waiting') return (b.verified ? 0 : 1) - (a.verified ? 0 : 1) || new Date(a.created_at) - new Date(b.created_at);
      if (f.sort === 'active') return b.deals_30d - a.deals_30d;
      if (f.sort === 'revenue') return b.paid_cents - a.paid_cents;
      return new Date(b.created_at) - new Date(a.created_at);
    });
    return r;
  }
  var demoHH = [
    { business_id: 'hh1', name: 'La Cantina', street: '1204 S Congress Ave', zip: '78704', plan: 'pro', details: '$6 margaritas, $4 well drinks and $3 street tacos at the bar.', days: [1, 2, 3, 4, 5], start_time: '16:00', end_time: '19:00', starts_on: '2026-12-01', ends_on: '2026-12-30', tabc_permit: 'MB123456', tabc_verified: true, tabc_check_status: 'confirmed', tabc_check_note: 'TABC: LA CANTINA (LA CANTINA LLC), 1204 S CONGRESS AVE, Austin 78704. Type MB, Active.' },
    { business_id: 'hh2', name: 'Corner Taqueria', street: '5 E 6th St', zip: '78701', plan: 'starter', details: 'Half-price appetizers and $5 beer.', days: [2, 3], start_time: '15:00', end_time: '18:00', starts_on: '2026-12-01', ends_on: '2026-12-20', tabc_permit: 'BG555555', tabc_verified: false, tabc_check_status: 'review', tabc_check_note: 'TABC: SOMEONE ELSES BAR, 900 ELM ST. Doesn\'t match: name.' }
  ];
  // Sample metrics: steady growth with a lunch and an after-work peak.
  function demoMetrics(days) {
    var weekly = days > 31, n = weekly ? Math.ceil(days / 7) + 1 : days, series = [], now = new Date();
    for (var i = n - 1; i >= 0; i--) {
      var d = new Date(now.getTime() - i * (weekly ? 7 : 1) * 86400e3), g = (n - i) / n, s = weekly ? 7 : 1, wk = weekly ? 1 : (d.getDay() === 0 || d.getDay() === 6 ? 1.4 : 1);
      var grabs = Math.round((40 + 60 * g) * s * wk + (i % 3) * 4);
      series.push({ day: d.toISOString().slice(0, 10), customers: Math.round((12 + 20 * g) * s + (i % 4)), businesses: Math.round((0.6 + g) * s * ((i % 3) ? 1 : 0.4)),
                    deals: Math.round((9 + 9 * g) * s * wk), grabs: grabs, redeemed: Math.round(grabs * (0.74 + (i % 5) * 0.02)) });
    }
    var sum = function (k) { return series.reduce(function (a, r) { return a + r[k]; }, 0); };
    var cur = { new_customers: sum('customers'), active_customers: Math.round(sum('grabs') * 0.42), new_businesses: sum('businesses'), active_businesses: 31, deals: sum('deals'),
                grabs: sum('grabs'), redeemed: sum('redeemed'), settled: sum('grabs') - 12, settled_scanned: sum('redeemed'), value_cents: sum('redeemed') * 1180, new_follows: Math.round(sum('customers') * 0.8) };
    var prev = {}; Object.keys(cur).forEach(function (k) { prev[k] = Math.round(cur[k] * (k === 'active_businesses' ? 0.9 : 0.78)); });
    var hours = [], peak = [0, 0, 0, 0, 0, 0, 0, 1, 2, 3, 5, 14, 22, 16, 7, 6, 11, 19, 24, 18, 10, 6, 3, 1];
    peak.forEach(function (v, h) { hours.push({ hour: h, grabs: v * Math.round(days / 3), redeemed: Math.round(v * days / 3 * 0.78) }); });
    return { days: days, bucket: weekly ? 'week' : 'day', now: cur, prev: prev,
      totals: { customers: 1840, businesses: 137, approved: 118, follows: 2210, grabs: 9600, redeemed: 7420 },
      engagement: { repeat_customers: Math.round(cur.active_customers * 0.38), redeeming_customers: cur.active_customers, deals_no_grabs: Math.round(cur.deals * 0.09), deals_ended: cur.deals - 6, repeating_posts: Math.round(cur.deals * 0.27) },
      series: series, by_hour: hours, by_weekday: [9, 6, 7, 8, 11, 16, 14].map(function (v, w) { return { dow: w, grabs: v * days * 2 }; }),
      top_businesses: demoRows.filter(function (b) { return b.verified && b.deals_30d; }).slice(0, 10).map(function (b, i) { return { id: b.id, name: b.name, plan: b.plan, deals: 14 - i, grabs: 120 - i * 9, redeemed: 96 - i * 8, value_cents: (96 - i * 8) * 1250 }; }),
      health: { emails_sent: 48, emails_failed: 1, emails_waiting: 0, emails_held: 0, email_enabled: true, email_test_mode: false, repeating_active: 22, repeating_errors: 2, open_reports: 2 } };
  }
  var demoWatch = (function () {
    var day = 86400e3, now = Date.now(), iso = function (d) { return new Date(now - d * day).toISOString(); };
    return {
      summary: { scored_customers: 412, low_customers: 3, average_pct: 81, open_reports: 2, flagged_businesses: 2 },
      customers: [
        { id: 'c1', email: 'grabber99@example.com', joined_at: iso(40), finished: 14, came: 2, missed: 12, pct: 14, last_grab_at: iso(1), places: 9, open_grabs: 3 },
        { id: 'c2', email: 'x7k2m9qp4r@privaterelay.appleid.com', joined_at: iso(70), finished: 9, came: 3, missed: 6, pct: 33, last_grab_at: iso(4), places: 4, open_grabs: 0 },
        { id: 'c3', email: 'jordan.l@example.com', joined_at: iso(25), finished: 6, came: 3, missed: 3, pct: 50, last_grab_at: iso(2), places: 3, open_grabs: 1 }
      ],
      businesses: [
        { id: 'demo-4', name: 'Corner Taqueria', plan: 'starter', total: 3, open: 2, last_at: iso(1), reasons: { not_honored: 2, misleading: 1 } },
        { id: 'demo-9', name: 'Hyde Park Bakery', plan: 'free', total: 2, open: 0, last_at: iso(20), reasons: { not_as_advertised: 2 } }
      ],
      open_reports: [
        { id: 'r1', created_at: iso(1), reason: 'not_honored', note: 'They said the deal was over even though the app showed 40 minutes left.', business: 'Corner Taqueria', deal: '50% off any taco plate', reporter: 'casey@example.com' },
        { id: 'r2', created_at: iso(3), reason: 'misleading', note: null, business: 'Corner Taqueria', deal: 'Free chips and queso', reporter: 'morgan@example.com' }
      ]
    };
  })();
  function demoApi() {
    demoRows = buildDemo();
    var p = function (v) { return new Promise(function (r) { setTimeout(function () { r(v); }, 120); }); };
    return {
      overview: function () {
        var all = demoRows, pend = all.filter(function (b) { return !b.verified; }), by = function (pl) { return all.filter(function (b) { return b.plan === pl; }).length; };
        var mrr = by('starter') * 7900 + by('pro') * 12900, ind = {};
        all.forEach(function (b) { ind[b.vertical] = ind[b.vertical] || { vertical: b.vertical, businesses: 0, mrr_cents: 0 }; ind[b.vertical].businesses++; ind[b.vertical].mrr_cents += b.mrr_cents; });
        var interest = all.filter(function (b) { return b.wants_plan.length; });
        var paid = all.filter(function (b) { return b.paid_cents; }), live = all.filter(function (b) { return b.sub && b.sub.status !== 2 && b.sub.status !== 5; });
        var payingIn = function (t) { return paid.filter(function (b) { return b.sub.tier === t; }).length; }, sum = function (list) { return list.reduce(function (a, b) { return a + b.paid_cents; }, 0); };
        mrr = sum(paid); Object.keys(ind).forEach(function (k) { ind[k].mrr_cents = sum(paid.filter(function (b) { return b.vertical === k; })); });
        var recent = live.slice(0, 9).map(function (b) { return Object.assign({ business_id: b.id, name: b.name, cents: SUB_PRICE[b.sub.product_id], updated_at: b.sub.created_at }, b.sub); });
        recent.splice(2, 0, { business_id: 'demo-x', name: 'Allandale Books 3', product_id: 'com.zambux.Zambux.starter.monthly', tier: 'starter', status: 2, auto_renew: false, expires_at: new Date(Date.now() - 86400e3 * 2).toISOString(), environment: 'Production', cents: 7900, updated_at: new Date(Date.now() - 86400e3 * 2).toISOString() });
        recent.push({ business_id: 'demo-t', name: 'My test business', product_id: 'com.zambux.Zambux.pro.monthly', tier: 'pro', status: 1, auto_renew: true, expires_at: new Date(Date.now() + 3600e3).toISOString(), environment: 'Sandbox', cents: 12900, updated_at: new Date().toISOString() });
        recent.sort(function (a, b) { return new Date(b.updated_at) - new Date(a.updated_at); });
        return p({
          subscriptions: { paying: paid.length, starter: payingIn('starter'), pro: payingIn('pro'), founding: paid.filter(function (b) { return /founding$/.test(b.sub.product_id); }).length, mrr_cents: mrr,
            ending: live.filter(function (b) { return b.sub.auto_renew === false && b.sub.status !== 3; }).length, payment_problem: live.filter(function (b) { return b.sub.status === 3 || b.sub.status === 4; }).length,
            ended_30d: 1, comped: all.filter(function (b) { return b.comped; }).length, test: 1,
            by_product: paid.reduce(function (a, b) { a[b.sub.product_id] = (a[b.sub.product_id] || 0) + 1; return a; }, {}), recent: recent },
          businesses: { total: all.length, approved: all.length - pend.length, pending: pend.length }, by_plan: { free: by('free'), starter: by('starter'), pro: by('pro') },
          projected_mrr_cents: mrr, prices: { starter: 7900, pro: 12900 }, plan_interest: { businesses: interest.length, starter: 0, pro: interest.length, value_cents: interest.length * 12900 },
          activity_30d: { deals: 412, grabs: 2210, redeemed: 1790, settled: 2204 }, open_reports: 2,
          queue: pend.sort(function (a, b) { return b.waiting_hours - a.waiting_hours; }).slice(0, 8).map(function (b) { return { id: b.id, name: b.name, vertical: b.vertical, zip: b.zip, owner_email: b.owner_email, waiting_hours: b.waiting_hours }; }),
          by_industry: Object.keys(ind).map(function (k) { return ind[k]; }).sort(function (a, b) { return b.businesses - a.businesses; }),
          by_city: [{ city: 'Austin', businesses: all.length, approved: all.length - pend.length, paying: paid.length, mrr_cents: mrr }],
          funnel: { created: all.length, verified: all.length - pend.length, posted: Math.round(all.length * 0.72), redeemed: Math.round(all.length * 0.6), paying: paid.length }
        });
      },
      pendingHH: function () { return p(demoHH.slice()); },
      reviewHH: function (id) { demoHH = demoHH.filter(function (h) { return h.business_id !== id; }); return p({}); },
      tabc: function () { return p({ tabc_permit: 'MB188256', tabc_verified: false, tabc_check_status: 'review', tabc_check_note: 'TABC: OLIVE GARDEN OF TEXAS #1044 (OLIVE GARDEN OF TEXAS LLC), 8833 BURNET RD, Austin 78757. Type MB, Active, expires 2027-07-31. Business gave: Corner Taqueria, 5 E 6th St 78701. Doesn\'t match: name and address.' }); },
      setTabc: function () { return p({}); },
      tabcQueue: function () { return p([{ business_id: 'demo-4', name: 'Corner Taqueria', street: '5 E 6th St', city: 'Austin', zip: '78701', plan: 'starter', permit: 'BG555555', check_status: 'review', check_note: 'TABC: SOMEONE ELSES BAR, 900 ELM ST. Doesn\'t match: name.', tries: 2, requested: true }, { business_id: 'demo-60', name: demoRows[60].name, street: demoRows[60].street, city: 'Austin', zip: demoRows[60].zip, plan: demoRows[60].plan, permit: 'MB000000', check_status: 'not_found', check_note: null, tries: 1, requested: false }]); },
      rejectTabc: function () { return p({}); },
      metrics: function (days) { return p(demoMetrics(days)); },
      watch: function () { return p(demoWatch); },
      resolveReport: function (id) { demoWatch.open_reports = demoWatch.open_reports.filter(function (r) { return r.id !== id; }); demoWatch.summary.open_reports = demoWatch.open_reports.length; return p({}); },
      list: function (f) { var r = demoFilter(f); return p({ total: r.length, rows: r.slice((f.page - 1) * f.size, f.page * f.size) }); },
      approve: function (id) { var b = demoRows.filter(function (x) { return x.id === id; })[0]; b.verified = true; b.waiting_hours = null; return p({}); },
      unverify: function (id) { var b = demoRows.filter(function (x) { return x.id === id; })[0]; b.verified = false; b.waiting_hours = 1; return p({}); },
      reject: function (id) { demoRows = demoRows.filter(function (x) { return x.id !== id; }); return p({}); },
      setTier: function (id, tier) { var b = demoRows.filter(function (x) { return x.id === id; })[0]; b.plan = tier; b.mrr_cents = tier === 'pro' ? 12900 : tier === 'starter' ? 7900 : 0; b.comped = tier !== 'free' && !b.paid_cents; return p({}); },
      waitlist: function () { return p({ total: 14, by_city: [{ city: 'Dallas', total: 7, businesses: 5, customers: 2, latest: new Date().toISOString() }, { city: 'Houston', total: 4, businesses: 3, customers: 1, latest: new Date().toISOString() }, { city: 'San Antonio', total: 3, businesses: 2, customers: 1, latest: new Date().toISOString() }], recent: [] }); }
    };
  }

  // ---------- routing (filters live in the address) ----------
  function parseHash() {
    var h = location.hash.replace(/^#\/?/, ''), parts = h.split('?'), page = parts[0] || 'overview', q = {};
    (parts[1] || '').split('&').forEach(function (kv) { if (!kv) return; var s = kv.split('='); q[decodeURIComponent(s[0])] = decodeURIComponent((s[1] || '').replace(/\+/g, ' ')); });
    return { page: page, q: q };
  }
  function filtersFromQ(q) {
    return { q: q.q || '', status: q.status || 'all', plan: q.plan || 'all', vertical: q.vertical || 'all', view: q.view || 'all', sort: q.sort || 'newest', size: parseInt(q.size, 10) || 25, page: Math.max(1, parseInt(q.page, 10) || 1) };
  }
  function go(page, q) {
    var parts = []; Object.keys(q || {}).forEach(function (k) { var v = q[k]; if (v !== '' && v != null && v !== 'all' && !(k === 'page' && v === 1) && !(k === 'size' && v === 25) && !(k === 'sort' && v === 'newest')) parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(v)); });
    var next = '#/' + page + (parts.length ? '?' + parts.join('&') : '');
    if (location.hash === next) route(); else location.hash = next;
  }

  // ---------- shell ----------
  function shell(active, body, extraHead) {
    var pend = state.overview ? state.overview.businesses.pending : '';
    var nav = [['overview', 'Overview'], ['metrics', 'Metrics'], ['businesses', 'Businesses'], ['queue', 'Verification queue'], ['watch', 'Watch list'], ['revenue', 'Revenue']].map(function (n) {
      var href = n[0] === 'queue' ? '#/businesses?view=pending&sort=waiting' : '#/' + n[0];
      var openReports = state.overview ? state.overview.open_reports : 0;
      var badge = n[0] === 'queue' && pend ? '<span class="badge">' + esc(pend) + '</span>' : n[0] === 'watch' && openReports ? '<span class="badge">' + esc(openReports) + '</span>' : (n[0] === 'businesses' && state.overview ? '<span style="color:#C9D6EA;font-weight:500">' + num(state.overview.businesses.total) + '</span>' : '');
      return '<a href="' + href + '"' + (active === n[0] ? ' class="on"' : '') + '><span>' + n[1] + '</span>' + badge + '</a>';
    }).join('');
    return '<div class="shell"><aside class="side"><div class="brand">Zambux <span>Admin</span></div><nav class="nav" aria-label="Sections">' + nav + '</nav>' +
      '<div class="who">' + esc(state.user ? state.user.email : '') + '<br><button id="signout">Sign out</button></div></aside>' +
      '<main class="main"><div class="head"><div><h1>' + esc(extraHead.title) + '</h1><div class="sub">' + extraHead.sub + '</div></div>' +
      (DEMO ? '<div class="sample">Sample data. Nothing here is real, and nothing is saved.</div>' : '') + '</div>' +
      (state.notice ? '<div class="ok" role="status">' + esc(state.notice) + '</div>' : '') +
      (state.error ? '<div class="err" role="alert">' + esc(state.error) + '</div>' : '') + body + '</main></div>' + (state.drawer ? drawer(state.drawer) : '');
  }

  // ---------- pages ----------
  function overviewPage() {
    var o = state.overview;
    if (!o) return shell('overview', '<div class="card empty">Loading…</div>', { title: 'Overview', sub: '' });
    var settled = o.activity_30d.settled, rate = settled ? Math.round(100 * o.activity_30d.redeemed / settled) : null;
    var oldest = o.queue.length ? o.queue[0].waiting_hours : 0, late = o.queue.filter(function (q) { return q.waiting_hours >= GOAL_HOURS; }).length;
    var s = subs(o), watch = s.ending + s.payment_problem;
    var kpis = [
      ['Monthly revenue', money(s.mrr_cents), '<span class="sm2">from App Store subscriptions, before Apple\'s share</span>'],
      ['Paying businesses', num(s.paying), '<span class="sm2">' + num(s.starter) + ' Starter, ' + num(s.pro) + ' Pro' + (s.comped ? ', plus ' + num(s.comped) + ' on a paid plan without paying' : '') + '</span>'],
      ['Subscriptions to watch', num(watch), watch ? '<a href="#/revenue" class="sm2">' + num(s.ending) + ' cancelling, ' + num(s.payment_problem) + ' with a payment problem</a>' : '<span class="sm2">Nobody cancelling and no failed payments</span>'],
      ['Show-up, last 30 days', rate == null ? '-' : rate + '%', '<span class="sm2">' + num(o.activity_30d.redeemed) + ' of ' + num(settled) + ' finished grabs were scanned</span>'],
      ['Needs attention', num(o.businesses.pending + o.open_reports), (late ? '<span class="bad">' + late + ' past ' + GOAL_HOURS + ' hours</span> ' : '') + '<span class="sm2">' + num(o.businesses.pending) + ' to verify, ' + num(o.open_reports) + ' reports</span>']
    ].map(function (k) { return '<div class="card kpi"><div class="lbl">' + k[0] + '</div><div class="v">' + k[1] + '</div><div class="d">' + k[2] + '</div></div>'; }).join('');

    var queue = o.queue.length ? o.queue.map(function (q) {
      var pct = Math.min(100, Math.round(100 * q.waiting_hours / GOAL_HOURS)), late = q.waiting_hours >= GOAL_HOURS, hot = q.waiting_hours >= 36;
      return '<a href="#/businesses?view=pending&sort=waiting&open=' + encodeURIComponent(q.id) + '" style="display:block;text-decoration:none;color:inherit;padding:8px 0"><div style="display:flex;justify-content:space-between;gap:8px"><b>' + esc(q.name) + '</b><span class="' + (hot ? 'bad' : '') + '">' + esc(hoursText(q.waiting_hours)) + ' waiting</span></div>' +
        '<div class="sm2">' + esc(vname(q.vertical)) + ', ' + esc(q.zip) + (q.owner_email ? ', ' + emailText(q.owner_email) : '') + '</div>' +
        '<div class="track" style="margin-top:6px"><div class="fill" style="width:' + pct + '%;background:' + (hot ? '#C4263B' : '#0B2545') + '"></div></div>' + (late ? '<div class="bad" style="font-size:12px;margin-top:2px">Past the ' + GOAL_HOURS + ' hour goal</div>' : '') + '</a>';
    }).join('') : '<div class="sm2">Nobody is waiting. Nice.</div>';

    var maxI = Math.max.apply(null, o.by_industry.map(function (i) { return i.businesses; }).concat([1]));
    var ind = o.by_industry.map(function (i) {
      return '<div style="margin-bottom:12px"><div style="display:flex;justify-content:space-between"><b>' + esc(vname(i.vertical)) + '</b><span class="n">' + num(i.businesses) + ' &middot; ' + money(i.mrr_cents) + '</span></div><div class="track" style="margin-top:6px"><div class="fill" style="width:' + Math.round(100 * i.businesses / maxI) + '%"></div></div></div>';
    }).join('');
    var cities = o.by_city.map(function (c) {
      return '<tr><td><a href="#/businesses?q=' + encodeURIComponent(c.city) + '" style="font-weight:700;text-decoration:none">' + esc(c.city) + '</a></td><td class="n">' + num(c.businesses) + '</td><td class="n">' + num(c.approved) + '</td><td class="n">' + num(c.paying) + '</td><td class="n">' + money(c.mrr_cents) + '</td></tr>';
    }).join('');
    var f = o.funnel, steps = [['Created a business account', f.created], ['Verified', f.verified], ['Posted a first zambux', f.posted], ['Got a first redemption', f.redeemed], ['Paying', f.paying]];
    var funnel = steps.map(function (s) {
      var pct = f.created ? Math.round(100 * s[1] / f.created) : 0;
      return '<div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px 16px;margin-bottom:10px"><div style="flex:0 0 220px;font-weight:600">' + s[0] + '</div><div class="track" style="flex:1 1 220px;height:16px"><div class="fill" style="width:' + pct + '%"></div></div><div style="flex:0 0 130px"><b>' + num(s[1]) + '</b> <span class="sm2">' + pct + '%</span></div></div>';
    }).join('');

    var body = '<section class="kpis">' + kpis + '</section>' + permitCard() + hhCard() +
      '<section class="cols"><div class="card" style="flex:2 1 460px"><div style="display:flex;justify-content:space-between;align-items:baseline"><h2 style="font-size:20px">Waiting for approval</h2><a href="#/businesses?view=pending&sort=waiting" style="font-weight:600">Open queue</a></div><div class="sub" style="margin-bottom:6px">Oldest first. Goal: every business checked within ' + GOAL_HOURS + ' hours.</div>' + queue + '</div>' +
      '<div class="card" style="flex:1 1 320px"><h2 style="font-size:20px;margin-bottom:12px">By industry</h2>' + ind + '</div></section>' +
      '<section class="cols"><div class="card" style="flex:1 1 420px"><h2 style="font-size:20px">By city</h2><div class="sub" style="margin-bottom:8px">One row per market.</div><div class="tablewrap"><table class="t"><thead><tr><th>City</th><th class="n">Businesses</th><th class="n">Approved</th><th class="n">Paying</th><th class="n">Monthly revenue</th></tr></thead><tbody>' + cities + '</tbody></table></div></div>' +
      '<div class="card" style="flex:2 1 460px"><h2 style="font-size:20px">From sign-up to paying</h2><div class="sub" style="margin-bottom:12px">Where businesses drop off.</div>' + funnel + '</div></section>' + waitlistCard();
    return shell('overview', body, { title: 'Overview', sub: 'Austin. Numbers update each time you open this page.' });
  }

  // ---------- metrics ----------
  var PERIODS = [[7, '7 days'], [30, '30 days'], [90, '90 days']];
  function daysFromQ(q) { var d = parseInt(q.days, 10); return d === 7 || d === 90 ? d : 30; }
  function pct(a, b) { return b ? Math.round(100 * a / b) : null; }
  // Change against the period before. Up is good for every number on this page.
  function delta(cur, prev, days) {
    var span = '<span class="sm2"> vs the ' + days + ' days before</span>';
    if (!prev && !cur) return '<span class="sm2">No change</span>';
    if (!prev) return '<span class="good">New</span>' + span;
    var p = Math.round(100 * (cur - prev) / prev);
    if (p === 0) return '<span class="sm2">Same as the ' + days + ' days before</span>';
    return '<span class="' + (p > 0 ? 'good' : 'bad') + '">' + (p > 0 ? '&#9650; ' : '&#9660; ') + Math.abs(p) + '%</span>' + span;
  }
  function shortDay(iso, weekly) {
    var d = new Date(iso + 'T12:00:00');
    return (weekly ? 'Wk of ' : '') + d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }
  function hourText(h) { return (h % 12 === 0 ? 12 : h % 12) + (h < 12 ? 'a' : 'p'); }
  // Simple bar chart in SVG. rows: [{label, values: [..]}]; keys: [{name, color}]. Grouped bars, hover shows numbers.
  function bars(rows, keys, opts) {
    opts = opts || {};
    var W = 720, H = opts.height || 200, padL = 36, padB = 26, padT = 10, innerW = W - padL - 8, innerH = H - padB - padT;
    var max = 1; rows.forEach(function (r) { r.values.forEach(function (v) { if (v > max) max = v; }); });
    var nice = Math.pow(10, Math.floor(Math.log10(max))), top = Math.ceil(max / nice) * nice; if (top < 4) top = 4;
    var slot = innerW / Math.max(rows.length, 1), gap = Math.min(6, slot * 0.25), bw = Math.max(1.5, (slot - gap) / keys.length);
    var every = Math.max(1, Math.ceil(rows.length / (opts.maxLabels || 10))), out = [];
    [0, 0.5, 1].forEach(function (f) {
      var y = padT + innerH - f * innerH;
      out.push('<line x1="' + padL + '" x2="' + (W - 8) + '" y1="' + y + '" y2="' + y + '" stroke="#E5E7EB"/>');
      out.push('<text x="' + (padL - 6) + '" y="' + (y + 4) + '" text-anchor="end" font-size="11" fill="#5A6B82">' + num(Math.round(top * f)) + '</text>');
    });
    rows.forEach(function (r, i) {
      var x0 = padL + i * slot + gap / 2, tip = r.label + ': ' + keys.map(function (k, j) { return k.name + ' ' + num(r.values[j]); }).join(', ');
      out.push('<g><title>' + esc(tip) + '</title>');
      r.values.forEach(function (v, j) {
        var h = Math.max(v ? 1.5 : 0, innerH * v / top);
        out.push('<rect x="' + (x0 + j * bw).toFixed(1) + '" y="' + (padT + innerH - h).toFixed(1) + '" width="' + Math.max(1, bw - 1).toFixed(1) + '" height="' + h.toFixed(1) + '" rx="2" fill="' + keys[j].color + '"/>');
      });
      out.push('<rect x="' + (padL + i * slot).toFixed(1) + '" y="' + padT + '" width="' + slot.toFixed(1) + '" height="' + innerH + '" fill="transparent"/></g>');
      if (i % every === 0) out.push('<text x="' + (padL + i * slot + slot / 2).toFixed(1) + '" y="' + (H - 8) + '" text-anchor="middle" font-size="11" fill="#5A6B82">' + esc(r.short || r.label) + '</text>');
    });
    var legend = keys.length > 1 ? '<div style="display:flex;flex-wrap:wrap;gap:14px;margin-top:6px">' + keys.map(function (k) { return '<span class="sm2" style="display:inline-flex;align-items:center;gap:6px"><span style="width:12px;height:12px;border-radius:3px;background:' + k.color + '"></span>' + esc(k.name) + '</span>'; }).join('') + '</div>' : '';
    return '<div class="tablewrap"><svg viewBox="0 0 ' + W + ' ' + H + '" style="width:100%;min-width:420px;height:auto;display:block" role="img" aria-label="' + esc(opts.label || 'Chart') + '">' + out.join('') + '</svg></div>' + legend;
  }
  function metricsPage(q) {
    var days = daysFromQ(q), m = state.metrics;
    var tabs = '<div class="tabs" role="group" aria-label="Period">' + PERIODS.map(function (p) { return '<button class="tab' + (days === p[0] ? ' on' : '') + '" data-days="' + p[0] + '">Last ' + p[1] + '</button>'; }).join('') + '</div>';
    var head = { title: 'Metrics', sub: 'How Zambux is doing over time. Austin time. Test accounts count until the pre-launch cleanup.' };
    if (!m || m.days !== days) return shell('metrics', tabs + '<div class="card empty">Loading…</div>', head);
    var c = m.now, p = m.prev, weekly = m.bucket === 'week';
    var show = pct(c.settled_scanned, c.settled), showPrev = pct(p.settled_scanned, p.settled);
    var showDelta = show == null || showPrev == null ? '<span class="sm2">' + num(c.settled_scanned) + ' of ' + num(c.settled) + ' finished grabs</span>'
      : (show === showPrev ? '<span class="sm2">Same as the ' + days + ' days before</span>' : '<span class="' + (show > showPrev ? 'good' : 'bad') + '">' + (show > showPrev ? '&#9650; ' : '&#9660; ') + Math.abs(show - showPrev) + ' points</span><span class="sm2"> vs the ' + days + ' days before</span>');
    var k = [
      ['New customers', num(c.new_customers), delta(c.new_customers, p.new_customers, days)],
      ['Customers who grabbed', num(c.active_customers), delta(c.active_customers, p.active_customers, days)],
      ['Grabs', num(c.grabs), delta(c.grabs, p.grabs, days)],
      ['Redeemed (scanned)', num(c.redeemed), delta(c.redeemed, p.redeemed, days)],
      ['Show-up rate', show == null ? '-' : show + '%', showDelta],
      ['Brought to businesses', '<span style="color:#15803D">' + money(Math.round(c.value_cents / 100) * 100) + '</span>', delta(c.value_cents, p.value_cents, days) + '<div class="sm2">at least, from the deal items alone</div>'],
      ['Zambux posted', num(c.deals), delta(c.deals, p.deals, days)],
      ['Businesses posting', num(c.active_businesses), delta(c.active_businesses, p.active_businesses, days)],
      ['New businesses', num(c.new_businesses), delta(c.new_businesses, p.new_businesses, days)]
    ].map(function (x) { return '<div class="card kpi"><div class="lbl">' + x[0] + '</div><div class="v">' + x[1] + '</div><div class="d">' + x[2] + '</div></div>'; }).join('');

    var rows = function (pick) { return m.series.map(function (r) { return { label: shortDay(r.day, weekly), short: shortDay(r.day, false), values: pick(r) }; }); };
    var per = weekly ? 'week' : 'day';
    var chart = function (title, sub, body) { return '<div class="card" style="flex:1 1 440px"><h2 style="font-size:20px">' + title + '</h2><div class="sub" style="margin-bottom:10px">' + sub + '</div>' + body + '</div>'; };
    var activity = chart('Grabs and redemptions', 'Per ' + per + '. The gap between the bars is people who grabbed and didn\'t come in.',
      bars(rows(function (r) { return [r.grabs, r.redeemed]; }), [{ name: 'Grabs', color: '#9DB4D6' }, { name: 'Redeemed', color: '#0B2545' }], { label: 'Grabs and redemptions per ' + per }));
    var signups = chart('New customers', 'Customer accounts created per ' + per + '.',
      bars(rows(function (r) { return [r.customers]; }), [{ name: 'Customers', color: '#0B2545' }], { label: 'New customers per ' + per }));
    var bizups = chart('New businesses', 'Business accounts created per ' + per + '.',
      bars(rows(function (r) { return [r.businesses]; }), [{ name: 'Businesses', color: '#FF7A00' }], { label: 'New businesses per ' + per, height: 180 }));
    var posted = chart('Zambux posted', 'Per ' + per + ', including repeating ones.',
      bars(rows(function (r) { return [r.deals]; }), [{ name: 'Zambux', color: '#FF7A00' }], { label: 'Zambux posted per ' + per, height: 180 }));
    var hrs = m.by_hour.filter(function (h) { return h.hour >= 6; });
    var whenH = chart('When customers grab', 'By hour of day, last ' + days + ' days. Low hours are the slow times businesses want filled.',
      bars(hrs.map(function (h) { return { label: hourText(h.hour) + 'm', short: hourText(h.hour), values: [h.grabs, h.redeemed] }; }), [{ name: 'Grabs', color: '#9DB4D6' }, { name: 'Redeemed', color: '#0B2545' }], { label: 'Grabs by hour', maxLabels: 18, height: 180 }));
    var order = [1, 2, 3, 4, 5, 6, 0];
    var whenD = chart('By day of the week', 'Grabs, last ' + days + ' days.',
      bars(order.map(function (w) { var x = m.by_weekday.filter(function (d) { return d.dow === w; })[0] || { grabs: 0 }; return { label: DAY_SHORT[w], values: [x.grabs] }; }), [{ name: 'Grabs', color: '#0B2545' }], { label: 'Grabs by day of the week', height: 180 }));

    var e = m.engagement, t = m.totals;
    var kv = function (a, b) { return '<div class="kv"><span>' + a + '</span><b>' + b + '</b></div>'; };
    var noGrab = pct(e.deals_no_grabs, e.deals_ended);
    var engage = '<div class="card" style="flex:1 1 320px"><h2 style="font-size:20px;margin-bottom:8px">Engagement</h2>' +
      kv('Customers who came back', num(e.repeat_customers) + ' <span class="sm2">of ' + num(e.redeeming_customers) + ' who redeemed' + (e.redeeming_customers ? ' (' + pct(e.repeat_customers, e.redeeming_customers) + '%)' : '') + '</span>') +
      kv('Zambux with no grabs', num(e.deals_no_grabs) + ' <span class="sm2">of ' + num(e.deals_ended) + ' that ended' + (noGrab != null ? ' (' + noGrab + '%)' : '') + '</span>') +
      kv('Posted by a repeating zambux', num(e.repeating_posts) + ' <span class="sm2">of ' + num(c.deals) + '</span>') +
      kv('Grabs per zambux', c.deals ? (c.grabs / c.deals).toFixed(1) : '-') +
      kv('New follows', num(c.new_follows) + ' <span class="sm2">' + num(t.follows) + ' in all</span>') +
      '<div class="lbl" style="margin-top:14px">All time</div>' +
      kv('Customers', num(t.customers)) + kv('Businesses', num(t.businesses) + ' <span class="sm2">' + num(t.approved) + ' approved</span>') +
      kv('Grabs / redeemed', num(t.grabs) + ' / ' + num(t.redeemed)) + '</div>';

    var h = m.health, mail = !h.email_enabled ? '<span class="bad">Off</span>' : h.email_test_mode ? '<span class="bad">Test mode</span>' : '<span class="good">Live</span>';
    var warn = function (n) { return n ? '<span class="bad">' + num(n) + '</span>' : '0'; };
    var health = '<div class="card" style="flex:1 1 320px"><h2 style="font-size:20px;margin-bottom:8px">Health</h2>' +
      kv('Emails', mail) + kv('Sent, last ' + days + ' days', num(h.emails_sent)) + kv('Failed, last ' + days + ' days', warn(h.emails_failed)) +
      kv('Waiting to send now', h.emails_waiting > 20 ? '<span class="bad">' + num(h.emails_waiting) + '</span>' : num(h.emails_waiting)) +
      kv('Repeating zambux on', num(h.repeating_active)) + kv('Repeating zambux that couldn\'t post', warn(h.repeating_errors)) +
      kv('Open customer reports', warn(h.open_reports)) + '</div>';

    var top = m.top_businesses.length ? m.top_businesses.map(function (b, i) {
      return '<tr><td class="sm2">' + (i + 1) + '</td><td><a href="#/businesses?q=' + encodeURIComponent(b.name) + '" style="font-weight:700;text-decoration:none">' + esc(b.name) + '</a></td><td>' + planPill(b.plan) + '</td><td class="n">' + num(b.deals) + '</td><td class="n">' + num(b.grabs) + '</td><td class="n"><b>' + num(b.redeemed) + '</b></td><td class="n">' + (b.grabs ? pct(b.redeemed, b.grabs) + '%' : '-') + '</td><td class="n" style="color:#15803D;font-weight:700">' + money(Math.round(b.value_cents / 100) * 100) + '</td></tr>';
    }).join('') : '<tr><td colspan="8" class="sm2" style="padding:16px 10px">No activity in this period yet.</td></tr>';
    var topCard = '<section class="card"><h2 style="font-size:20px">Top businesses</h2><div class="sub" style="margin-bottom:8px">Most redemptions in the last ' + days + ' days.</div><div class="tablewrap"><table class="t"><thead><tr><th>#</th><th>Business</th><th>Plan</th><th class="n">Zambux</th><th class="n">Grabs</th><th class="n">Redeemed</th><th class="n">Show-up</th><th class="n">Brought in</th></tr></thead><tbody>' + top + '</tbody></table></div></section>';

    var body = tabs + '<section class="kpis">' + k + '</section>' +
      '<section class="cols">' + activity + signups + '</section>' +
      '<section class="cols">' + whenH + whenD + '</section>' +
      '<section class="cols">' + bizups + posted + '</section>' + topCard +
      '<section class="cols">' + engage + health + '</section>' +
      '<div class="sm2">Updated ' + esc(new Date(m.generated_at || Date.now()).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })) + '. Open the page again for fresh numbers.</div>';
    return shell('metrics', body, head);
  }

  // ---------- watch list ----------
  var REASONS = { not_honored: 'Not honored', not_as_advertised: 'Not as advertised', misleading: 'Misleading', not_authorized: 'Not authorized', inappropriate: 'Inappropriate', other: 'Other' };
  function reasonText(r) { return REASONS[r] || String(r || '').replace(/_/g, ' '); }
  function watchPage() {
    var w = state.watch, head = { title: 'Watch list', sub: 'Spot problems early. Nothing here happens automatically.' };
    if (!w) return shell('watch', '<div class="card empty">Loading…</div>', head);
    var s = w.summary;
    var kpis = [
      ['Open reports', num(s.open_reports), s.open_reports ? '<span class="bad">Needs a look</span>' : '<span class="sm2">None waiting</span>'],
      ['Businesses with reports', num(s.flagged_businesses), '<span class="sm2">an open report, or 2+ in 90 days</span>'],
      ['Low show-up customers', num(s.low_customers), '<span class="sm2">below 60% of their last 20 grabs</span>'],
      ['Average show-up', s.average_pct == null ? '-' : s.average_pct + '%', '<span class="sm2">' + num(s.scored_customers) + ' customers with 5+ finished grabs</span>']
    ].map(function (k) { return '<div class="card kpi"><div class="lbl">' + k[0] + '</div><div class="v">' + k[1] + '</div><div class="d">' + k[2] + '</div></div>'; }).join('');

    var reps = w.open_reports.length ? w.open_reports.map(function (r) {
      return '<div style="border-top:1px solid #DCE2EC;padding:14px 0"><div style="display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px"><div><b>' + esc(r.business) + '</b> &middot; ' + esc(r.deal) +
        '<div class="sm2">' + esc(reasonText(r.reason)) + ' &middot; ' + esc(dateText(r.created_at)) + (r.reporter ? ' &middot; from ' + emailText(r.reporter) : '') + '</div></div>' +
        '<div style="display:flex;gap:8px;align-items:flex-start"><button class="btn pri sm" data-rep-ok="' + esc(r.id) + '">Resolved</button><button class="btn sm" data-rep-no="' + esc(r.id) + '">Dismiss</button></div></div>' +
        (r.note ? '<div style="margin-top:8px;padding:10px 12px;background:#F4F7FB;border-radius:10px">' + esc(r.note) + '</div>' : '') + '</div>';
    }).join('') : '<div class="sm2" style="padding:8px 0">No open reports.</div>';
    var repCard = '<section class="card"' + (w.open_reports.length ? ' style="border:1.5px dashed #FF7A00"' : '') + '><h2 style="font-size:20px">Open reports (' + w.open_reports.length + ')</h2><div class="sub">What customers reported about a deal. Look into it, then mark it resolved or dismiss it.</div>' + reps + '</section>';

    var biz = w.businesses.length ? w.businesses.map(function (b) {
      var why = Object.keys(b.reasons || {}).map(function (k) { return esc(reasonText(k)) + ' &times;' + b.reasons[k]; }).join(', ');
      return '<tr><td><a href="#/businesses?q=' + encodeURIComponent(b.name) + '" style="font-weight:700;text-decoration:none">' + esc(b.name) + '</a></td><td>' + planPill(b.plan) + '</td><td class="n"><b>' + num(b.total) + '</b></td><td class="n">' + (b.open ? '<span class="bad">' + num(b.open) + '</span>' : '0') + '</td><td>' + why + '</td><td>' + esc(dateText(b.last_at)) + '</td></tr>';
    }).join('') : '<tr><td colspan="6" class="sm2" style="padding:16px 10px">No business has an open report or 2+ reports in the last 90 days.</td></tr>';
    var bizCard = '<section class="card"><h2 style="font-size:20px">Businesses with reports</h2><div class="sub" style="margin-bottom:8px">Last 90 days. Repeated reports of the same kind are the ones to act on.</div><div class="tablewrap"><table class="t"><thead><tr><th>Business</th><th>Plan</th><th class="n">Reports</th><th class="n">Open</th><th>Reasons</th><th>Latest</th></tr></thead><tbody>' + biz + '</tbody></table></div></section>';

    var cust = w.customers.length ? w.customers.map(function (c) {
      return '<tr><td><b>' + (c.email ? emailText(c.email) : 'Deleted account') + '</b><div class="sm2">joined ' + esc(dateText(c.joined_at)) + '</div></td><td class="n"><span class="' + (c.pct < 40 ? 'bad' : '') + '">' + c.pct + '%</span></td><td class="n">' + num(c.came) + ' of ' + num(c.finished) + '</td><td class="n">' + num(c.missed) + '</td><td class="n">' + num(c.places) + '</td><td class="n">' + num(c.open_grabs) + '</td><td>' + esc(dateText(c.last_grab_at)) + '</td></tr>';
    }).join('') : '<tr><td colspan="7" class="sm2" style="padding:16px 10px">Nobody is below 60%.</td></tr>';
    var custCard = '<section class="card"><h2 style="font-size:20px">Customers who often don\'t show up</h2><div class="sub" style="margin-bottom:8px">Below 60% of their last 20 finished grabs (5 or more). Grabs they let go don\'t count. Customers don\'t see this list.</div><div class="tablewrap"><table class="t"><thead><tr><th>Customer</th><th class="n">Show-up</th><th class="n">Came in</th><th class="n">Missed</th><th class="n">Places</th><th class="n">Open grabs</th><th>Last grab</th></tr></thead><tbody>' + cust + '</tbody></table></div></section>';

    return shell('watch', '<section class="kpis">' + kpis + '</section>' + repCard + bizCard + custCard, head);
  }

  function permitWhy(x) {
    if (x.requested) return 'The owner asked us to check it';
    var tries = ' (' + x.tries + (x.tries === 1 ? ' try' : ' tries') + ')';
    return { review: 'Name, address or type does not match', error: 'TABC could not be reached', not_found: 'Number not found' + tries, inactive: 'Not active' + tries }[x.check_status] || 'Not checked yet';
  }
  function permitCard() {
    var q = state.permits; if (!q || !q.length) return '';
    var items = q.map(function (x) {
      return '<div style="border-top:1px solid #DCE2EC;padding:14px 0"><div style="display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px"><div><b>' + esc(x.name) + '</b><div class="sm2">' + esc(x.street) + ', ' + esc(x.city || 'Austin') + ' ' + esc(x.zip) + ' &middot; ' + esc(x.plan) + ' plan</div></div>' +
        '<div style="display:flex;gap:8px;align-items:flex-start"><button class="btn pri sm" data-tabc-ok="' + esc(x.business_id) + '">Confirm permit</button><button class="btn danger sm" data-tabc-no="' + esc(x.business_id) + '">Turn down&hellip;</button></div></div>' +
        '<div style="font:700 18px monospace;margin:8px 0 4px">' + esc(x.permit) + '</div>' +
        '<div class="sm2" style="font-weight:700' + (x.requested ? ';color:#C45F00' : '') + '">' + esc(permitWhy(x)) + '</div>' +
        (x.check_note ? '<div class="sm2" style="margin-top:4px">' + esc(x.check_note) + '</div>' : '') + '</div>';
    }).join('');
    return '<section class="card" style="border:1.5px dashed #FF7A00"><h2 style="font-size:20px">Permits to check (' + q.length + ')</h2><div class="sub">Every TABC permit that is not confirmed. Owners who asked come first. Look it up on TABC before confirming.</div>' + items + '</section>';
  }

  function hhCard() {
    var h = state.hh; if (!h || !h.length) return '';
    var items = h.map(function (x) {
      var permit = 'TABC permit ' + esc(x.tabc_permit || 'none') + ': ' + (x.tabc_verified ? '<b style="color:#15803D">confirmed</b>' : '<b style="color:#C4263B">not confirmed</b>');
      return '<div style="border-top:1px solid #DCE2EC;padding:14px 0"><div style="display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px"><div><b>' + esc(x.name) + '</b><div class="sm2">' + esc(x.street) + ', Austin ' + esc(x.zip) + ' &middot; ' + esc(x.plan) + ' plan</div></div>' +
        '<div style="display:flex;gap:8px;align-items:flex-start"><button class="btn pri sm" data-hh-ok="' + esc(x.business_id) + '">Approve</button><button class="btn danger sm" data-hh-no="' + esc(x.business_id) + '">Reject&hellip;</button></div></div>' +
        '<div style="margin:10px 0;padding:12px;background:#F4F7FB;border-radius:10px;font-weight:600">' + esc(x.details) + '</div>' +
        '<div class="sm2">' + esc(daysText(x.days)) + ' &middot; ' + esc(prettyTime(x.start_time)) + ' to ' + esc(prettyTime(x.end_time)) + ' &middot; ' + esc(x.starts_on) + ' to ' + esc(x.ends_on) + '</div>' +
        '<div class="sm2" style="margin-top:4px">' + permit + '</div>' + (x.tabc_check_note ? '<div class="sm2" style="margin-top:4px">' + esc(x.tabc_check_note) + '</div>' : '') + '</div>';
    }).join('');
    return '<section class="card" style="border:1.5px dashed #FF7A00"><h2 style="font-size:20px">Happy hours to review (' + h.length + ')</h2><div class="sub">Customers do not see a happy hour until you approve it. Check the wording and the permit.</div>' + items + '</section>';
  }

  function waitlistCard() {
    var w = state.waitlist; if (!w) return '';
    var rows = w.by_city.length ? w.by_city.map(function (c) {
      return '<tr><td><b>' + esc(c.city) + '</b></td><td class="n">' + num(c.businesses) + '</td><td class="n">' + num(c.customers) + '</td><td class="n"><b>' + num(c.total) + '</b></td><td>' + esc(dateText(c.latest)) + '</td></tr>';
    }).join('') : '<tr><td colspan="5" class="sm2" style="padding:16px 10px">Nobody has joined a waitlist yet.</td></tr>';
    return '<section class="card"><h2 style="font-size:20px">Waiting for their city</h2><div class="sub" style="margin-bottom:8px">People outside Austin who left an email. ' + num(w.total) + ' in all. Where the most are waiting is the next city to open.</div><div class="tablewrap"><table class="t"><thead><tr><th>City</th><th class="n">Businesses</th><th class="n">Customers</th><th class="n">Total</th><th>Latest</th></tr></thead><tbody>' + rows + '</tbody></table></div></section>';
  }

  var VIEWS = [['all', 'All'], ['pending', 'Waiting for approval'], ['waiting_24h', 'Waiting over 24 hours'], ['dormant_30d', 'No zambux in 30 days'],
               ['paying', 'Paying'], ['ending', 'Cancelling'], ['payment_problem', 'Payment problem'], ['comped', 'Paid plan, not paying']];
  // Subscriptions (App Store). Before migration 062 the server sends none: treat that as "nothing yet".
  function subs(o) { return o.subscriptions || { paying: 0, starter: 0, pro: 0, founding: 0, mrr_cents: 0, ending: 0, payment_problem: 0, ended_30d: 0, comped: 0, test: 0, by_product: {}, recent: [] }; }
  var SUB_STATUS = { 1: ['Active', '#DCFCE7', '#14532D'], 2: ['Ended', '#E6EEF9', '#4A5A72'], 3: ['Payment failed', '#FDE8E8', '#8A1C1C'], 4: ['Grace period', '#FFF1E0', '#7A3A00'], 5: ['Refunded', '#FDE8E8', '#8A1C1C'] };
  function productName(id) { var m = /\.(starter|pro)\.(monthly|founding)$/.exec(id || ''); return m ? (m[1] === 'pro' ? 'Pro' : 'Starter') + (m[2] === 'founding' ? ' (founding)' : '') : (id || '-'); }
  function subPill(s) {
    if (!s) return '';
    var live = s.status === 1 || s.status === 4, st = live && s.auto_renew === false ? ['Cancelling', '#FFF1E0', '#7A3A00'] : (SUB_STATUS[s.status] || ['Unknown', '#E6EEF9', '#4A5A72']);
    return pill(st[0], st[1], st[2]) + (s.environment && s.environment !== 'Production' ? ' ' + pill('Test', '#E6EEF9', '#4A5A72') : '');
  }
  function subWhen(s) {
    if (!s || !s.expires_at) return '';
    var live = s.status === 1 || s.status === 4 || s.status === 3;
    return (live ? (s.auto_renew === false ? 'Ends ' : s.status === 3 ? 'Was due ' : 'Renews ') : 'Ended ') + dateText(s.expires_at);
  }
  // Apple's Hide My Email gives a random forwarding address. Mail still reaches the person; the tag says why it looks odd.
  function hiddenApple(e) { return /@privaterelay\.appleid\.com$/i.test(e || ''); }
  // In lists the random address is replaced by a badge (hover shows the address). The business drawer keeps the address
  // under the badge, because mail sent to it still reaches the owner.
  function appleBadge(e) { return '<span title="' + esc(e) + '">' + pill('Apple sign-in', '#0B2545', '#fff') + '</span>'; }
  function emailText(e) { return hiddenApple(e) ? appleBadge(e) : esc(e); }
  function emailFull(e) { return hiddenApple(e) ? appleBadge(e) + '<div class="sm2" style="margin-top:4px">Email hidden by Apple. Mail to ' + esc(e) + ' still reaches them.</div>' : esc(e); }
  function pill(text, bg, fg) { return '<span class="pill" style="background:' + bg + ';color:' + fg + '">' + esc(text) + '</span>'; }
  function planPill(p) { return p === 'pro' ? pill('Pro', '#0B2545', '#fff') : p === 'starter' ? pill('Starter', '#D6E6FB', '#0B2545') : pill('Free', '#E6EEF9', '#0B2545'); }
  var HH = { waiting: ['Waiting for review', '#FFF1E0', '#7A3A00'], live: ['Live', '#DCFCE7', '#14532D'], paused: ['Paused', '#FDE8E8', '#8A1C1C'],
             sent_back: ['Sent back', '#FDE8E8', '#8A1C1C'], ended: ['Ended', '#E6EEF9', '#4A5A72'] };
  function hhPill(st) { var h = HH[st]; return h ? pill(h[0], h[1], h[2]) : '<span class="sm2">-</span>'; }
  function statusPill(b) {
    if (b.verified) return pill('Approved', '#DCFCE7', '#14532D');
    return b.profile_done === false ? pill('Setting up', '#E6EEF9', '#4A5A72') : pill('Pending', '#FFF1E0', '#7A3A00');
  }

  function permitFor(id) { return (state.permits || []).filter(function (x) { return x.business_id === id; })[0] || null; }
  function permitTag(id) {
    var x = permitFor(id); if (!x) return '';
    return '<div style="margin-top:4px">' + pill(x.requested ? 'Owner asked' : 'Permit to check', '#FF7A00', '#0B2545') + '</div>';
  }
  // A line above the list, so a waiting permit is seen even when its business is on another page or filtered out.
  function permitNotice() {
    var q = state.permits; if (!q || !q.length) return '';
    var names = q.slice(0, 5).map(function (x) {
      return '<button type="button" data-permit="' + esc(x.business_id) + '" style="background:none;border:0;padding:0;font:inherit;font-weight:700;color:#0B2545;text-decoration:underline;cursor:pointer">' + esc(x.name) + '</button>' + (x.requested ? ' <span class="sm2">(owner asked)</span>' : '');
    }).join(', ');
    return '<section class="card" role="status" style="border:1.5px dashed #FF7A00;padding:12px 14px;margin-bottom:14px"><b>' + q.length + (q.length === 1 ? ' permit' : ' permits') + ' to check:</b> ' + names +
      (q.length > 5 ? ' and ' + (q.length - 5) + ' more on <a href="#/overview">Overview</a>' : '') + '</section>';
  }

  function businessesPage(q) {
    var f = filtersFromQ(q), L = state.list;
    var verts = (state.overview ? state.overview.by_industry : []).map(function (i) { return i.vertical; });
    var tabs = VIEWS.map(function (v) { return '<button class="tab' + (f.view === v[0] ? ' on' : '') + '" data-view="' + v[0] + '">' + v[1] + '</button>'; }).join('');
    function sel(id, val, opts) { return '<select id="' + id + '" aria-label="' + id + '">' + opts.map(function (o) { return '<option value="' + esc(o[0]) + '"' + (o[0] === val ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('') + '</select>'; }
    var filters = '<section class="card"><div class="filters"><label class="grow"><span class="lbl" style="display:block;margin-bottom:4px">Search</span><input id="f-q" type="text" style="width:100%" placeholder="Business name, owner email, address or ZIP" value="' + esc(f.q) + '"></label>' +
      '<label><span class="lbl" style="display:block;margin-bottom:4px">Status</span>' + sel('f-status', f.status, [['all', 'All'], ['approved', 'Approved'], ['pending', 'Pending']]) + '</label>' +
      '<label><span class="lbl" style="display:block;margin-bottom:4px">Plan</span>' + sel('f-plan', f.plan, [['all', 'All'], ['free', 'Free'], ['starter', 'Starter'], ['pro', 'Pro']]) + '</label>' +
      '<label><span class="lbl" style="display:block;margin-bottom:4px">Industry</span>' + sel('f-vertical', f.vertical, [['all', 'All']].concat(verts.map(function (v) { return [v, vname(v)]; }))) + '</label>' +
      '<label><span class="lbl" style="display:block;margin-bottom:4px">Sort</span>' + sel('f-sort', f.sort, [['newest', 'Newest'], ['oldest', 'Oldest'], ['waiting', 'Waiting longest'], ['name', 'Name'], ['active', 'Most active'], ['revenue', 'Pays the most']]) + '</label>' +
      '<button class="btn sm" id="f-clear" style="align-self:flex-end">Clear filters</button></div></section>';

    var table;
    if (!L) table = '<div class="empty">Loading…</div>';
    else if (!L.rows.length) table = '<div class="empty">No businesses match these filters.</div>';
    else {
      table = '<div class="tablewrap"><table class="t"><thead><tr><th>Business</th><th>Plan</th><th>Status</th><th>Happy hour</th><th class="n">Zambux, 30d</th><th class="n">Show-up</th><th class="n">Pays a month</th></tr></thead><tbody>' +
        L.rows.map(function (b) {
          var open = state.drawer && state.drawer.id === b.id;
          return '<tr class="row' + (open ? ' sel' : '') + '" data-open="' + esc(b.id) + '" tabindex="0"><td><b>' + esc(b.name) + '</b><div class="sm2">' + esc(vname(b.vertical)) + ', ' + esc(b.zip) + (b.owner_email ? ', ' + emailText(b.owner_email) : '') + '</div></td><td>' + planPill(b.plan) + (b.comped ? ' <span class="sm2">not paying</span>' : '') + '</td><td>' + statusPill(b) + (b.waiting_hours != null ? '<div class="sm2 ' + (b.waiting_hours >= 36 ? 'bad' : '') + '">' + esc(hoursText(b.waiting_hours)) + ' waiting</div>' : '') + permitTag(b.id) + '</td><td>' + hhPill(b.hh_status) + '</td><td class="n">' + num(b.deals_30d) + '</td><td class="n">' + (b.show_up_pct == null ? '-' : b.show_up_pct + '%') + '</td><td class="n">' + (b.paid_cents ? '<b>' + money(b.paid_cents) + '</b>' : '<span class="sm2">-</span>') + (b.sub ? '<div style="margin-top:4px">' + subPill(b.sub) + '</div>' : '') + '</td></tr>';
        }).join('') + '</tbody></table></div>';
    }
    var total = L ? L.total : 0, from = total ? (f.page - 1) * f.size + 1 : 0, to = Math.min(total, f.page * f.size), pages = Math.max(1, Math.ceil(total / f.size));
    var pager = '<div class="pager"><span class="sm2">' + (L ? 'Showing ' + num(from) + ' to ' + num(to) + ' of ' + num(total) : '') + '</span><div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><label class="sm2">Rows ' + sel('f-size', String(f.size), [['25', '25'], ['50', '50'], ['100', '100']]) + '</label><button class="btn sm" id="prev"' + (f.page <= 1 ? ' disabled' : '') + '>Previous</button><span>Page ' + f.page + ' of ' + pages + '</span><button class="btn sm" id="next"' + (f.page >= pages ? ' disabled' : '') + '>Next</button></div></div>';
    var body = permitNotice() + '<div class="tabs" role="group" aria-label="Saved views">' + tabs + '</div>' + filters + '<section class="card" style="padding:6px 14px 14px">' + table + pager + '</section>';
    return shell('businesses', body, { title: 'Businesses', sub: L ? num(L.total) + ' match your filters. Only ' + f.size + ' are loaded at a time, so this stays fast at any size.' : '' });
  }

  function revenuePage() {
    var o = state.overview;
    if (!o) return shell('revenue', '<div class="card empty">Loading…</div>', { title: 'Revenue', sub: '' });
    var s = subs(o), bp = s.by_product || {}, net = Math.round(s.mrr_cents * 0.85);
    var kpi = function (l, v, d) { return '<div class="card kpi"><div class="lbl">' + l + '</div><div class="v">' + v + '</div><div class="d">' + d + '</div></div>'; };
    var kpis = kpi('Monthly revenue', money(s.mrr_cents), num(s.paying) + ' paying ' + (s.paying === 1 ? 'business' : 'businesses') + ', at the App Store price') +
      kpi('After Apple\'s share', money(net), 'About 85% (Small Business Program, 15% to Apple)') +
      kpi('Yearly run rate', money(s.mrr_cents * 12), 'Monthly revenue times 12') +
      kpi('Cancelling', num(s.ending), 'Still paying until their end date, then back to Free');
    var PRODUCTS = [['com.zambux.Zambux.starter.monthly', 'Starter', 7900], ['com.zambux.Zambux.starter.founding', 'Starter, founding', 4900], ['com.zambux.Zambux.pro.monthly', 'Pro', 12900], ['com.zambux.Zambux.pro.founding', 'Pro, founding', 9900]];
    var prodRows = PRODUCTS.map(function (x) { var n = bp[x[0]] || 0; return '<tr><td><b>' + x[1] + '</b></td><td class="n">' + money(x[2]) + '</td><td class="n">' + num(n) + '</td><td class="n">' + money(n * x[2]) + '</td></tr>'; }).join('') +
      '<tr><td><b>Total</b></td><td></td><td class="n"><b>' + num(s.paying) + '</b></td><td class="n"><b>' + money(s.mrr_cents) + '</b></td></tr>';
    var watch = [['Cancelling', s.ending, 'They turned off renewal. Their plan ends on the end date.', 'ending'],
                 ['Payment problem', s.payment_problem, 'Apple couldn\'t charge them and is retrying. In the grace period they keep their plan.', 'payment_problem'],
                 ['Ended in the last 30 days', s.ended_30d, 'Cancelled, expired or refunded.', ''],
                 ['Paid plan, not paying', s.comped, 'Given by an admin, or a test purchase.', 'comped'],
                 ['Test purchases', s.test, 'TestFlight (Sandbox). Never counted as revenue.', '']]
      .map(function (w) { return '<div class="kv"><span><b>' + w[0] + '</b><div class="sm2">' + w[2] + '</div></span><span>' + (w[3] && w[1] ? '<a href="#/businesses?view=' + w[3] + '" style="font-weight:700">' + num(w[1]) + '</a>' : '<b>' + num(w[1]) + '</b>') + '</span></div>'; }).join('');
    var recent = s.recent.length ? s.recent.map(function (x) {
      return '<tr><td><a href="#/businesses?q=' + encodeURIComponent(x.name) + '" style="font-weight:700;text-decoration:none">' + esc(x.name) + '</a></td><td>' + esc(productName(x.product_id)) + '</td><td>' + subPill(x) + '</td><td>' + esc(subWhen(x)) + '</td><td class="n">' + money(x.cents) + '</td><td>' + esc(dateText(x.updated_at)) + '</td></tr>';
    }).join('') : '<tr><td colspan="6" class="sm2" style="padding:16px 10px">No subscriptions yet. They show up here as soon as someone subscribes in the app.</td></tr>';
    var body = '<section class="kpis">' + kpis + '</section>' +
      '<section class="cols"><div class="card" style="flex:2 1 460px"><h2 style="font-size:20px">By plan</h2><div class="sub" style="margin-bottom:8px">Paying subscriptions only. Founding members pay their locked price.</div><div class="tablewrap"><table class="t"><thead><tr><th>Plan</th><th class="n">Price a month</th><th class="n">Paying</th><th class="n">A month</th></tr></thead><tbody>' + prodRows + '</tbody></table></div></div>' +
      '<div class="card" style="flex:1 1 340px"><h2 style="font-size:20px">To watch</h2><div class="sub" style="margin-bottom:6px">Tap a number to see the businesses.</div>' + watch + '</div></section>' +
      '<section class="card"><h2 style="font-size:20px">Latest changes</h2><div class="sub" style="margin-bottom:8px">New subscriptions, renewals, cancellations and refunds, newest first.</div><div class="tablewrap"><table class="t"><thead><tr><th>Business</th><th>Plan</th><th>Status</th><th>Date</th><th class="n">A month</th><th>Updated</th></tr></thead><tbody>' + recent + '</tbody></table></div></section>' +
      '<div class="card sm2">Amounts are App Store prices before Apple\'s share and sales tax. What Apple actually pays out, and when, is in App Store Connect under Payments and Financial Reports.</div>';
    return shell('revenue', body, { title: 'Revenue', sub: 'Subscriptions bought in the app through Apple.' });
  }

  // ---------- drawer ----------
  function drawer(b) {
    var pending = !b.verified;
    var actions = '';
    if (pending && b.profile_done === false) {
      actions = '<div class="sm2" style="font-weight:700">The owner is still setting up: logo, phone number and website are required before you can approve. You will get an email when it is ready.</div>';
    } else if (pending) {
      actions = '<div><div class="lbl">What you checked</div>' + METHODS.map(function (m) { return '<label class="check"><input type="checkbox" name="method" value="' + m[0] + '"> ' + m[1] + '</label>'; }).join('') + '</div>' +
        '<label class="field"><span class="lbl">Notes (saved to the audit log)</span><textarea id="d-notes" placeholder="What you verified"></textarea></label>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn pri" id="d-approve">Approve</button><button class="btn danger" id="d-rejectgo">Reject&hellip;</button></div>' +
        '<div id="d-reject" hidden><label class="field"><span class="lbl">Reason for rejecting (required)</span><textarea id="d-reason"></textarea></label><button class="btn danger" id="d-rejectdo" style="margin-top:8px">Reject this business</button></div>';
    } else {
      actions = '<div id="d-un"><button class="btn danger" id="d-ungo">Take approval away&hellip;</button></div><div id="d-unbox" hidden><label class="field"><span class="lbl">Reason (required)</span><textarea id="d-unreason"></textarea></label><button class="btn danger" id="d-undo" style="margin-top:8px">Take approval away</button></div>';
    }
    return '<div class="drawer-bg" id="d-bg"></div><aside class="drawer" role="dialog" aria-label="' + esc(b.name) + '">' +
      '<div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start"><div><div class="lbl">Business</div><h2 style="font-size:22px">' + esc(b.name) + '</h2><div class="sm2">' + esc(b.street) + ', ' + esc(b.city || 'Austin') + ' ' + esc(b.zip) + '</div></div><button class="btn sm" id="d-close" aria-label="Close">Close</button></div>' +
      '<div>' + statusPill(b) + ' ' + planPill(b.plan) + '</div>' +
      '<div><div class="kv" style="border-top:0"><span>Owner</span><span>' + (b.owner_email ? emailFull(b.owner_email) : '-') + '</span></div><div class="kv"><span>Industry</span><span>' + esc(vname(b.vertical)) + ' &middot; ' + esc((b.categories || []).join(', ')) + '</span></div><div class="kv"><span>Joined</span><span>' + dateText(b.created_at) + '</span></div>' +
      (pending ? '<div class="kv"><span>Waiting</span><span class="' + (b.waiting_hours >= GOAL_HOURS ? 'bad' : '') + '">' + esc(b.waiting_hours + ' of ' + GOAL_HOURS + ' hours') + '</span></div>' : '') +
      '<div class="kv"><span>Happy hour</span><span>' + hhPill(b.hh_status) + '</span></div>' +
      '<div class="kv"><span>Subscription</span><span>' + (b.sub ? esc(productName(b.sub.product_id)) + ' ' + subPill(b.sub) + '<div class="sm2">' + esc(subWhen(b.sub)) + (b.paid_cents ? ', ' + money(b.paid_cents) + ' a month' : '') + '</div>' : (b.comped ? 'None. This plan was given by an admin.' : 'None')) + '</span></div>' +
      '<div class="kv"><span>Zambux, 30 days</span><span>' + num(b.deals_30d) + ' (last ' + esc(dateText(b.last_deal_at)) + ')</span></div>' +
      '<div class="kv"><span>Grabs / scanned, 30 days</span><span>' + num(b.grabs_30d) + ' / ' + num(b.redeemed_30d) + (b.show_up_pct != null ? ' (' + b.show_up_pct + '%)' : '') + '</span></div></div>' +
      '<label class="field"><span class="lbl">Plan</span><select id="d-plan" style="width:100%"><option value="free"' + (b.plan === 'free' ? ' selected' : '') + '>Free</option><option value="starter"' + (b.plan === 'starter' ? ' selected' : '') + '>Starter</option><option value="pro"' + (b.plan === 'pro' ? ' selected' : '') + '>Pro</option></select>' +
        (b.sub && (b.sub.status === 1 || b.sub.status === 4) && b.sub.environment === 'Production' ? '<span class="sm2" style="display:block;margin-top:4px">They pay through Apple. Changing the plan here doesn\'t change or stop their payment, and Apple\'s next update sets the plan back. They cancel in their iPhone\'s Settings.</span>' : '') + '</label>' +
      '<div id="d-tabc"></div><div id="d-msg" role="alert"></div>' + actions + '</aside>';
  }

  // ---------- rendering + events ----------
  var searchTimer = null;
  function render() {
    var r = parseHash(), html;
    if (!state.user) { renderLogin(); return; }
    if (r.page === 'businesses') html = businessesPage(r.q); else if (r.page === 'revenue') html = revenuePage(); else if (r.page === 'metrics') html = metricsPage(r.q); else if (r.page === 'watch') html = watchPage(); else html = overviewPage();
    var keep = document.activeElement && document.activeElement.id === 'f-q' ? document.activeElement.selectionStart : null;
    $app.innerHTML = html;
    if (keep != null) { var el = document.getElementById('f-q'); if (el) { el.focus(); el.setSelectionRange(keep, keep); } }
    bind(r);
  }
  function bind(r) {
    var $ = function (id) { return document.getElementById(id); };
    var so = $('signout'); if (so) so.onclick = signOut;
    if (r.page === 'businesses') {
      var f = filtersFromQ(r.q);
      var upd = function (patch) { var q = Object.assign({}, r.q, patch); delete q.open; go('businesses', q); };
      Array.prototype.forEach.call(document.querySelectorAll('[data-view]'), function (b) { b.onclick = function () { upd({ view: b.getAttribute('data-view'), page: 1 }); }; });
      ['status', 'plan', 'vertical', 'sort', 'size'].forEach(function (k) { var e = $('f-' + k); if (e) e.onchange = function () { var p = { page: 1 }; p[k] = e.value; upd(p); }; });
      var qi = $('f-q'); if (qi) qi.oninput = function () { clearTimeout(searchTimer); searchTimer = setTimeout(function () { upd({ q: qi.value, page: 1 }); }, 350); };
      var cl = $('f-clear'); if (cl) cl.onclick = function () { go('businesses', {}); };
      var pv = $('prev'), nx = $('next'); if (pv) pv.onclick = function () { upd({ page: f.page - 1 }); }; if (nx) nx.onclick = function () { upd({ page: f.page + 1 }); };
      Array.prototype.forEach.call(document.querySelectorAll('[data-open]'), function (row) {
        var open = function () { var id = row.getAttribute('data-open'); state.drawer = state.list.rows.filter(function (b) { return b.id === id; })[0] || null; state.error = null; state.notice = null; render(); };
        row.onclick = open; row.onkeydown = function (e) { if (e.key === 'Enter') open(); };
      });
      Array.prototype.forEach.call(document.querySelectorAll('[data-permit]'), function (el) {
        el.onclick = function () {
          var id = el.getAttribute('data-permit'), x = permitFor(id);
          var row = state.list ? state.list.rows.filter(function (b) { return b.id === id; })[0] : null;
          if (row) { state.drawer = row; state.error = null; state.notice = null; render(); } else if (x) go('businesses', { q: x.name, open: id });
        };
      });
    }
    if (r.page === 'overview') {
      Array.prototype.forEach.call(document.querySelectorAll('[data-tabc-ok]'), function (b) {
        b.onclick = function () { b.disabled = true; api.setTabc(b.getAttribute('data-tabc-ok'), true).then(function () { state.notice = 'Permit confirmed.'; return reload(); }).catch(function (e) { state.error = friendly(e); render(); }); };
      });
      Array.prototype.forEach.call(document.querySelectorAll('[data-tabc-no]'), function (b) {
        b.onclick = function () {
          var why = window.prompt('Why can this permit not be confirmed? The owner will read this.'); if (why == null) return; why = why.trim();
          if (!why) { state.error = 'Add a short reason first.'; render(); return; }
          b.disabled = true; api.rejectTabc(b.getAttribute('data-tabc-no'), why).then(function () { state.notice = 'The owner will see your reason.'; return reload(); }).catch(function (e) { state.error = friendly(e); render(); });
        };
      });
      Array.prototype.forEach.call(document.querySelectorAll('[data-hh-ok]'), function (b) {
        b.onclick = function () { b.disabled = true; api.reviewHH(b.getAttribute('data-hh-ok'), true).then(function () { state.notice = 'Happy hour approved. Customers can see it now.'; return reload(); }).catch(function (e) { state.error = friendly(e); render(); }); };
      });
      Array.prototype.forEach.call(document.querySelectorAll('[data-hh-no]'), function (b) {
        b.onclick = function () {
          var why = window.prompt('Why is this not approved? The owner will read this and can edit and send it again.'); if (why == null) return; why = why.trim();
          if (!why) { state.error = 'Add a short reason first.'; render(); return; }
          b.disabled = true; api.reviewHH(b.getAttribute('data-hh-no'), false, why).then(function () { state.notice = 'Happy hour sent back to the owner.'; return reload(); }).catch(function (e) { state.error = friendly(e); render(); });
        };
      });
    }
    if (r.page === 'metrics') {
      Array.prototype.forEach.call(document.querySelectorAll('[data-days]'), function (b) { b.onclick = function () { go('metrics', { days: b.getAttribute('data-days') }); }; });
    }
    if (r.page === 'watch') {
      var close = function (b, status) {
        var id = b.getAttribute(status === 'resolved' ? 'data-rep-ok' : 'data-rep-no');
        var note = window.prompt(status === 'resolved' ? 'What did you do about it? (optional, kept in the record)' : 'Why dismiss it? (optional, kept in the record)');
        if (note == null) return;
        b.disabled = true;
        api.resolveReport(id, status, note.trim()).then(function () { state.notice = status === 'resolved' ? 'Report marked resolved.' : 'Report dismissed.'; return reload(); }).catch(function (e) { state.error = friendly(e); render(); });
      };
      Array.prototype.forEach.call(document.querySelectorAll('[data-rep-ok]'), function (b) { b.onclick = function () { close(b, 'resolved'); }; });
      Array.prototype.forEach.call(document.querySelectorAll('[data-rep-no]'), function (b) { b.onclick = function () { close(b, 'dismissed'); }; });
    }
    if (state.drawer) bindDrawer(r);
  }
  function bindDrawer(r) {
    var $ = function (id) { return document.getElementById(id); }, b = state.drawer;
    var close = function () { state.drawer = null; render(); };
    $('d-bg').onclick = close; $('d-close').onclick = close;
    var msg = function (t, good) { var m = $('d-msg'); m.innerHTML = t ? '<div class="' + (good ? 'ok' : 'err') + '">' + esc(t) + '</div>' : ''; };
    var done = function (text) { state.notice = text; state.drawer = null; return reload(); };
    var run = function (btn, fn) { btn.disabled = true; msg(''); fn().catch(function (e) { msg(friendly(e)); btn.disabled = false; }); };
    // The TABC permit and what the automatic check found (loaded when the panel opens).
    api.tabc(b.id).then(function (t) {
      var box = $('d-tabc'); if (!box || !t || !t.tabc_permit) return;
      box.innerHTML = '<div class="card" style="padding:12px"><div class="lbl">TABC permit</div><div style="font:700 20px monospace;margin:4px 0">' + esc(t.tabc_permit) + '</div>' +
        (t.tabc_check_note ? '<div class="sm2" style="margin-bottom:6px">' + esc(t.tabc_check_note) + '</div>' : '') +
        '<div class="sm2" style="margin-bottom:8px">' + esc(TABC_STATUS[t.tabc_check_status] || 'Not checked yet.') + '</div>' +
        (t.tabc_verified ? '<div style="color:#15803D;font-weight:700">Permit confirmed</div><button class="btn danger sm" id="d-tabcoff" style="margin-top:6px">Remove confirmation</button>'
                         : '<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn pri sm" id="d-tabcon">I checked it. Confirm permit</button>' +
          (t.tabc_check_status === 'rejected' ? '' : '<button class="btn danger sm" id="d-tabcno">Can&rsquo;t confirm&hellip;</button>') + '</div>' +
          '<div id="d-tabcbox" hidden style="margin-top:10px"><label class="field"><span class="lbl">Reason (the owner will read this)</span><textarea id="d-tabcwhy" maxlength="300"></textarea></label>' +
          '<div class="sm2" style="margin:6px 0">The business stays approved and can keep posting zambux. It cannot post happy hours with this permit.</div>' +
          '<button class="btn danger sm" id="d-tabcnogo">Turn down permit</button></div>') + '</div>';
      var on = $('d-tabcon'), off = $('d-tabcoff'), no = $('d-tabcno');
      if (no) no.onclick = function () { $('d-tabcbox').hidden = false; $('d-tabcwhy').focus(); };
      if (no) $('d-tabcnogo').onclick = function () {
        var why = $('d-tabcwhy').value.trim(), go2 = $('d-tabcnogo'); if (!why) { msg('Add a short reason first.'); return; }
        run(go2, function () { return api.rejectTabc(b.id, why).then(function () { return done('Permit turned down for ' + b.name + '. The business is still approved.'); }); });
      };
      if (on) on.onclick = function () { on.disabled = true; api.setTabc(b.id, true).then(function () { state.notice = 'TABC permit confirmed for ' + b.name + '.'; state.drawer = null; return reload(); }).catch(function (e) { msg(friendly(e)); on.disabled = false; }); };
      if (off) off.onclick = function () { off.disabled = true; api.setTabc(b.id, false).then(function () { state.notice = 'Confirmation removed for ' + b.name + '.'; state.drawer = null; return reload(); }).catch(function (e) { msg(friendly(e)); off.disabled = false; }); };
    }).catch(function () {});
    $('d-plan').onchange = function () { var sel = $('d-plan'); run(sel, function () { return api.setTier(b.id, sel.value).then(function () { return done(b.name + ' is now on the ' + sel.value + ' plan.'); }); }); };
    if ($('d-approve')) {
      $('d-approve').onclick = function () {
        var methods = Array.prototype.map.call(document.querySelectorAll('input[name=method]:checked'), function (c) { return c.value; });
        if (!methods.length) { msg('Pick at least one thing you checked before approving.'); return; }
        run($('d-approve'), function () { return api.approve(b.id, methods, $('d-notes').value.trim()).then(function () { return done(b.name + ' is approved.'); }); });
      };
      $('d-rejectgo').onclick = function () { $('d-reject').hidden = false; $('d-reason').focus(); };
      $('d-rejectdo').onclick = function () { var why = $('d-reason').value.trim(); if (!why) { msg('Add a short reason first.'); return; } run($('d-rejectdo'), function () { return api.reject(b.id, why).then(function () { return done(b.name + ' was rejected and removed.'); }); }); };
    }
    if ($('d-ungo')) {
      $('d-ungo').onclick = function () { $('d-unbox').hidden = false; $('d-unreason').focus(); };
      $('d-undo').onclick = function () { var why = $('d-unreason').value.trim(); if (!why) { msg('Add a short reason first.'); return; } run($('d-undo'), function () { return api.unverify(b.id, why).then(function () { return done('Approval taken away from ' + b.name + '.'); }); }); };
    }
  }

  // ---------- loading ----------
  function reload() {
    var r = parseHash();
    state.loading = true; state.error = null;
    var jobs = [api.overview().then(function (o) { state.overview = o; })];
    // The waitlist card is optional: if its database function isn't there yet, the page simply leaves the card out.
    if (r.page === 'overview' || r.page === 'businesses') jobs.push(api.tabcQueue().then(function (q) { state.permits = q; }).catch(function () { state.permits = null; }));
    if (r.page === 'overview') jobs.push(api.pendingHH().then(function (h) { state.hh = h; }).catch(function () { state.hh = null; }));
    if (r.page === 'overview') jobs.push(api.waitlist().then(function (w) { state.waitlist = w; }).catch(function () { state.waitlist = null; }));
    if (r.page === 'businesses') jobs.push(api.list(filtersFromQ(r.q)).then(function (l) { state.list = l; }));
    if (r.page === 'metrics') jobs.push(api.metrics(daysFromQ(r.q)).then(function (m) { state.metrics = m; }));
    if (r.page === 'watch') jobs.push(api.watch().then(function (w) { state.watch = w; }));
    return Promise.all(jobs).then(function () {
      if (r.page === 'businesses' && r.q.open && !state.drawer && state.list) state.drawer = state.list.rows.filter(function (b) { return b.id === r.q.open; })[0] || null;
    }).catch(function (e) { state.error = friendly(e); }).then(function () { state.loading = false; render(); });
  }
  function route() { state.drawer = null; state.notice = null; if (!state.user) { render(); return; } state.list = state.list; reload(); }

  // ---------- sign in ----------
  function renderLogin(message) {
    $app.innerHTML = '<div class="login"><div class="brand" style="padding:0;color:#0B2545">Zambux <span>Admin</span></div><form class="card" id="login"><h1 style="font-size:22px">Sign in</h1><div class="sub">Admin accounts only.</div>' +
      (message ? '<div class="err" role="alert">' + esc(message) + '</div>' : '') +
      '<label class="field"><span class="lbl">Email</span><input id="em" type="email" autocomplete="username" required></label><label class="field"><span class="lbl">Password</span><input id="pw" type="password" autocomplete="current-password" required></label><button class="btn pri" id="go" type="submit">Sign in</button></form></div>';
    document.getElementById('login').onsubmit = function (e) {
      e.preventDefault(); var b = document.getElementById('go'); b.disabled = true; b.textContent = 'Signing in…';
      sb.auth.signInWithPassword({ email: document.getElementById('em').value.trim(), password: document.getElementById('pw').value }).then(function (res) {
        if (res.error) throw res.error; return secondStep(res.data.user);
      }).catch(function (err) { renderLogin(friendly(err)); });
    };
  }

  // ---------- two-step sign-in (authenticator app codes) ----------
  // Every admin must use a 6-digit code from an authenticator app after the password. Once an admin has set one up,
  // the database only treats them as an admin when they've entered a code (migration 073), so a stolen password alone
  // isn't enough. Lost the phone? In Supabase: Authentication > Users > the admin > remove the MFA factor, then set it up again.
  function secondStep(user) {
    return sb.auth.mfa.getAuthenticatorAssuranceLevel().then(function (res) {
      if (res.error) throw res.error;
      var a = res.data || {};
      if (a.currentLevel === 'aal2') return afterSignIn(user);
      if (a.nextLevel === 'aal2') return renderCode(user);
      return renderEnroll(user);
    });
  }
  function codeForm(title, sub, extra) {
    return '<div class="login"><div class="brand" style="padding:0;color:#0B2545">Zambux <span>Admin</span></div><form class="card" id="mfa"><h1 style="font-size:22px">' + title + '</h1><div class="sub">' + sub + '</div>' + (extra || '') +
      '<div class="err" role="alert" id="mfaerr" hidden></div>' +
      '<label class="field"><span class="lbl">6-digit code</span><input id="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required></label>' +
      '<button class="btn pri" id="mfago" type="submit">Continue</button>' +
      '<button class="btn" type="button" id="mfaout">Sign out</button>' +
      '<div class="sub" style="font-size:12px">Lost your phone? In Supabase, open Authentication, Users, your account, and remove the two-step factor. Then sign in and set it up again.</div></form></div>';
  }
  function showCodeError(m) { var e = document.getElementById('mfaerr'); e.textContent = m; e.hidden = false; var b = document.getElementById('mfago'); b.disabled = false; b.textContent = 'Continue'; }
  function wireCode(factorId, user) {
    document.getElementById('mfaout').onclick = signOut;
    var input = document.getElementById('code'); input.focus();
    document.getElementById('mfa').onsubmit = function (e) {
      e.preventDefault(); var b = document.getElementById('mfago'); b.disabled = true; b.textContent = 'Checking…';
      sb.auth.mfa.challengeAndVerify({ factorId: factorId, code: input.value.trim() }).then(function (res) {
        if (res.error) throw res.error; return afterSignIn(user);
      }).catch(function () { showCodeError('That code didn\'t work. Codes change every 30 seconds: try the newest one.'); input.select(); });
    };
  }
  function renderCode(user) {
    return sb.auth.mfa.listFactors().then(function (res) {
      if (res.error) throw res.error;
      var f = ((res.data && res.data.totp) || []).filter(function (x) { return x.status === 'verified'; })[0];
      if (!f) return renderEnroll(user);
      $app.innerHTML = codeForm('Enter your code', 'Open your authenticator app and type the 6-digit code for Zambux Admin.');
      wireCode(f.id, user);
    });
  }
  function renderEnroll(user) {
    // Clear any half-finished setup first, so a new QR code can be made.
    return sb.auth.mfa.listFactors().then(function (res) {
      var stale = ((res.data && res.data.all) || []).filter(function (x) { return x.status !== 'verified'; });
      return Promise.all(stale.map(function (x) { return sb.auth.mfa.unenroll({ factorId: x.id }); }));
    }).then(function () {
      return sb.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Zambux Admin', issuer: 'Zambux Admin' })   // the name authenticator apps show;
    }).then(function (res) {
      if (res.error) throw res.error;
      var t = res.data.totp || {};
      var qr = String(t.qr_code || '');
      var img = qr.indexOf('data:image/svg+xml') === 0 ? '<img alt="QR code for your authenticator app" style="width:200px;height:200px;align-self:center;background:#fff;border-radius:12px" src="' + esc(qr) + '">' : '';
      var extra = '<ol class="sub" style="margin:0;padding-left:18px;line-height:1.5"><li>Open an authenticator app on your phone (the iPhone Passwords app, Google Authenticator, 1Password or Authy).</li><li>Add a new code by scanning this QR code.</li><li>Type the 6-digit code it shows.</li></ol>' + img +
        '<div class="sub" style="font-size:12px">Can\'t scan? Enter this key instead: <code style="user-select:all;word-break:break-all">' + esc(t.secret || '') + '</code></div>';
      $app.innerHTML = codeForm('Set up two-step sign-in', 'Admin accounts need a code from your phone as well as the password, so a stolen password alone can\'t get in.', extra);
      wireCode(res.data.id, user);
    });
  }

  function afterSignIn(user) {
    return sb.from('admins').select('user_id').eq('user_id', user.id).then(function (res) {
      if (res.error || !res.data || !res.data.length) { return sb.auth.signOut().then(function () { renderLogin('This account is not an admin.'); }); }
      state.user = user; if (!location.hash) location.hash = '#/overview'; route();
    });
  }
  function signOut() { if (DEMO) { location.search = ''; return; } sb.auth.signOut().then(function () { state.user = null; state.overview = null; state.list = null; renderLogin(); }); }

  // ---------- start ----------
  window.addEventListener('hashchange', route);
  if (DEMO) {
    api = demoApi(); state.user = { email: 'you@example.com (sample)' }; route();
  } else {
    sb = window.supabase.createClient(window.ZAMBUX_ADMIN.url, window.ZAMBUX_ADMIN.key, { auth: { persistSession: true, autoRefreshToken: true } });
    sb.auth.getSession().then(function (res) {
      var s = res.data && res.data.session;
      if (s) return secondStep(s.user); renderLogin();
    }).catch(function () { renderLogin(); });
  }
})();
