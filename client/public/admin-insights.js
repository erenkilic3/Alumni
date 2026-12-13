/*
 * Admin insights: charts built from the /api/admin/overview payload.
 *
 *   window.AdminInsights.render({ users, alumni, jobs, applications })
 *
 * Plain SVG/HTML, no library. Every chart has a hover/focus tooltip and a table
 * view, and labels are inserted with textContent (names come from user data).
 */
(function (global) {
  'use strict';

  var WEEKS = 12;
  var SVG_NS = 'http://www.w3.org/2000/svg';
  var LOCALE = document.documentElement.lang || 'en';

  // Application stages in pipeline order; slot colors come from CSS (--viz-1..5).
  var STAGES = [
    ['PENDING', 'Pending'], ['REVIEWING', 'Reviewing'], ['SHORTLISTED', 'Shortlisted'],
    ['ACCEPTED', 'Accepted'], ['REJECTED', 'Rejected']
  ];
  var ROLES = [['STUDENT', 'Students'], ['ALUMNI', 'Alumni'], ['ADMIN', 'Admins']];

  var state = { data: null };

  /* ------------------------------------------------------------ helpers */
  function el(tag, attrs, text) {
    var n = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    if (text != null) n.textContent = text;
    return n;
  }
  function svg(tag, attrs) {
    var n = document.createElementNS(SVG_NS, tag);
    if (attrs) Object.keys(attrs).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    return n;
  }
  var fmt = function (n) { return Number(n).toLocaleString(LOCALE); };
  var pct = function (part, whole) { return whole ? Math.round((part / whole) * 100) : 0; };
  // "42%" in English, "%42" in Turkish.
  var pctText = function (n) { return (document.documentElement.lang === 'tr' ? '%' + n : n + '%'); };
  var t = function (s) { return global.AlumniI18n ? global.AlumniI18n.t(s) : s; };

  function startOfWeek(d) {
    var x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    var day = (x.getDay() + 6) % 7; // Monday = 0
    x.setDate(x.getDate() - day);
    return x;
  }

  // Count items per week for the last WEEKS weeks (oldest first).
  function weekly(items) {
    var thisWeek = startOfWeek(new Date());
    var buckets = [];
    for (var i = WEEKS - 1; i >= 0; i--) {
      var start = new Date(thisWeek); start.setDate(start.getDate() - i * 7);
      buckets.push({ start: start, value: 0 });
    }
    var first = buckets[0].start.getTime();
    (items || []).forEach(function (it) {
      var ts = new Date(it.createdAt || it.created_at || 0).getTime();
      if (!ts || ts < first) return;
      var idx = Math.floor((ts - first) / (7 * 864e5));
      if (idx >= 0 && idx < WEEKS) buckets[idx].value++;
    });
    return buckets;
  }

  function niceMax(v) {
    if (v <= 4) return 4;
    var pow = Math.pow(10, Math.floor(Math.log10(v)));
    var steps = [1, 2, 2.5, 5, 10];
    for (var i = 0; i < steps.length; i++) if (steps[i] * pow >= v) return steps[i] * pow;
    return 10 * pow;
  }

  /* ------------------------------------------------------------ tooltip */
  var tip;
  function showTip(target, value, label) {
    if (!tip) {
      tip = el('div', { class: 'viz-tip', role: 'tooltip' });
      document.body.appendChild(tip);
    }
    tip.textContent = '';
    tip.appendChild(el('strong', null, value));
    tip.appendChild(el('span', null, label));
    var r = target.getBoundingClientRect();
    tip.hidden = false;
    var w = tip.offsetWidth, h = tip.offsetHeight;
    var x = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), window.innerWidth - w - 8);
    var y = r.top - h - 8;
    if (y < 8) y = r.bottom + 8;
    tip.style.left = x + 'px';
    tip.style.top = y + 'px';
  }
  function hideTip() { if (tip) tip.hidden = true; }
  function hover(node, value, label) {
    node.setAttribute('tabindex', '0');
    node.setAttribute('aria-label', label + ': ' + value);
    var on = function () { node.classList.add('is-hover'); showTip(node, value, label); };
    var off = function () { node.classList.remove('is-hover'); hideTip(); };
    node.addEventListener('pointerenter', on);
    node.addEventListener('pointerleave', off);
    node.addEventListener('focus', on);
    node.addEventListener('blur', off);
  }

  /* ------------------------------------------------------------ table view */
  function table(headers, rows) {
    var tbl = el('table', { class: 'viz-table' });
    var thead = el('thead'); var tr = el('tr');
    headers.forEach(function (h) { tr.appendChild(el('th', { scope: 'col' }, h)); });
    thead.appendChild(tr); tbl.appendChild(thead);
    var tbody = el('tbody');
    rows.forEach(function (r) {
      var row = el('tr');
      r.forEach(function (c, i) { row.appendChild(el(i ? 'td' : 'th', i ? null : { scope: 'row' }, c)); });
      tbody.appendChild(row);
    });
    tbl.appendChild(tbody);
    return tbl;
  }

  // A card with title, a headline figure, and chart/table toggle.
  function card(container, opts) {
    var c = el('section', { class: 'viz-card' + (opts.wide ? ' viz-wide' : '') });
    var head = el('div', { class: 'viz-head' });
    var titles = el('div');
    titles.appendChild(el('h3', null, opts.title));
    if (opts.sub) titles.appendChild(el('p', { class: 'viz-sub' }, opts.sub));
    head.appendChild(titles);
    var toggle = el('button', { type: 'button', class: 'viz-toggle', 'aria-pressed': 'false' }, t('Table'));
    head.appendChild(toggle);
    c.appendChild(head);
    var body = el('div', { class: 'viz-body' });
    var alt = el('div', { class: 'viz-alt', hidden: '' });
    c.appendChild(body); c.appendChild(alt);
    toggle.addEventListener('click', function () {
      var showTable = toggle.getAttribute('aria-pressed') !== 'true';
      toggle.setAttribute('aria-pressed', String(showTable));
      toggle.textContent = showTable ? t('Chart') : t('Table');
      body.hidden = showTable; alt.hidden = !showTable;
    });
    container.appendChild(c);
    return { body: body, alt: alt };
  }

  function empty(body, text) { body.appendChild(el('p', { class: 'viz-empty' }, text)); }

  /* ------------------------------------------------------------ column chart */
  function columnChart(body, buckets, noun) {
    var width = Math.max(280, body.clientWidth || 480);
    var height = 180, padL = 30, padR = 8, padT = 18, padB = 26;
    var plotW = width - padL - padR, plotH = height - padT - padB;
    var max = niceMax(Math.max.apply(null, buckets.map(function (b) { return b.value; })));
    var band = plotW / buckets.length;
    var barW = Math.min(24, band * 0.6);
    var y = function (v) { return padT + plotH - (v / max) * plotH; };

    var s = svg('svg', { class: 'viz-svg', viewBox: '0 0 ' + width + ' ' + height, width: width, height: height, role: 'img' });
    s.setAttribute('aria-label', noun);

    // Gridlines and y ticks (0, half, max).
    [0, max / 2, max].forEach(function (v) {
      var gy = Math.round(y(v)) + 0.5;
      s.appendChild(svg('line', { x1: padL, x2: width - padR, y1: gy, y2: gy, class: v === 0 ? 'viz-axis' : 'viz-grid' }));
      var label = svg('text', { x: padL - 6, y: gy + 4, 'text-anchor': 'end', class: 'viz-tick' });
      label.textContent = fmt(v);
      s.appendChild(label);
    });

    buckets.forEach(function (b, i) {
      var cx = padL + band * i + band / 2;
      var x0 = cx - barW / 2, top = y(b.value), base = y(0);
      var g = svg('g', { class: 'viz-mark' });
      // Hit target: the full band, taller than the bar.
      g.appendChild(svg('rect', { x: padL + band * i, y: padT, width: band, height: plotH, class: 'viz-hit' }));
      if (b.value > 0) {
        var r = Math.min(4, barW / 2, base - top);
        g.appendChild(svg('path', {
          class: 'viz-bar',
          d: 'M' + x0 + ',' + base + 'V' + (top + r) + 'Q' + x0 + ',' + top + ' ' + (x0 + r) + ',' + top +
             'H' + (x0 + barW - r) + 'Q' + (x0 + barW) + ',' + top + ' ' + (x0 + barW) + ',' + (top + r) + 'V' + base + 'Z'
        }));
      }
      var weekLabel = b.start.toLocaleDateString(LOCALE, { day: 'numeric', month: 'short' });
      if (i % 3 === 2 || i === buckets.length - 1) {
        var xl = svg('text', { x: cx, y: height - 8, 'text-anchor': 'middle', class: 'viz-tick' });
        xl.textContent = weekLabel;
        s.appendChild(xl);
      }
      // Direct label only on the current week.
      if (i === buckets.length - 1) {
        var vl = svg('text', { x: cx, y: top - 6, 'text-anchor': 'middle', class: 'viz-value' });
        vl.textContent = fmt(b.value);
        s.appendChild(vl);
      }
      hover(g, fmt(b.value) + ' ' + noun, t('Week of') + ' ' + weekLabel);
      s.appendChild(g);
    });
    body.appendChild(s);
  }

  /* ------------------------------------------------------------ segmented bar */
  function segmented(body, parts, label) {
    var total = parts.reduce(function (sum, p) { return sum + p.value; }, 0);
    var wrap = el('div', { class: 'viz-seg-wrap' });
    wrap.appendChild(el('div', { class: 'viz-seg-label' }, label));
    if (!total) { empty(wrap, t('No data yet')); body.appendChild(wrap); return; }
    var bar = el('div', { class: 'viz-seg', role: 'group', 'aria-label': label });
    parts.forEach(function (p) {
      if (!p.value) return;
      var block = el('div', { class: 'viz-seg-part viz-slot-' + p.slot });
      block.style.flexGrow = String(p.value);
      var share = pctText(pct(p.value, total));
      var text = el('span', null, share);
      block.appendChild(text);
      hover(block, fmt(p.value) + ' · ' + share, t(p.name));
      bar.appendChild(block);
    });
    wrap.appendChild(bar);
    var legend = el('ul', { class: 'viz-legend' });
    parts.forEach(function (p) {
      var li = el('li');
      li.appendChild(el('span', { class: 'viz-key viz-slot-' + p.slot, 'aria-hidden': 'true' }));
      li.appendChild(el('span', null, t(p.name)));
      li.appendChild(el('strong', null, fmt(p.value)));
      legend.appendChild(li);
    });
    wrap.appendChild(legend);
    body.appendChild(wrap);
    // Hide a share label that does not fit its block (it stays in tooltip/table).
    requestAnimationFrame(function () {
      bar.querySelectorAll('.viz-seg-part').forEach(function (b) {
        var span = b.firstChild;
        span.style.visibility = span.scrollWidth + 12 > b.clientWidth ? 'hidden' : '';
      });
    });
  }

  /* ------------------------------------------------------------ ranked bars */
  function rankedBars(body, rows, noun) {
    if (!rows.length) { empty(body, t('No data yet')); return; }
    var max = Math.max.apply(null, rows.map(function (r) { return r.value; }));
    var list = el('div', { class: 'viz-rank' });
    rows.forEach(function (r) {
      var row = el('div', { class: 'viz-rank-row' });
      row.appendChild(el('span', { class: 'viz-rank-name', title: r.name }, t(r.name)));
      var track = el('span', { class: 'viz-rank-track' });
      var fill = el('span', { class: 'viz-rank-bar' + (r.other ? ' is-other' : '') });
      fill.style.width = Math.max(2, (r.value / max) * 100) + '%';
      track.appendChild(fill);
      row.appendChild(track);
      row.appendChild(el('span', { class: 'viz-rank-value' }, fmt(r.value)));
      hover(row, fmt(r.value) + ' ' + noun, t(r.name));
      list.appendChild(row);
    });
    body.appendChild(list);
  }

  /* ------------------------------------------------------------ render */
  function render(data) {
    state.data = data;
    var root = document.getElementById('adminInsights');
    if (!root || !data) return;
    root.textContent = '';
    LOCALE = document.documentElement.lang || 'en';

    var users = data.users || [], alumni = data.alumni || [], jobs = data.jobs || [], apps = data.applications || [];

    // 1. New members per week.
    var signups = weekly(users);
    var signupTotal = signups.reduce(function (s, b) { return s + b.value; }, 0);
    var c1 = card(root, { title: t('New members'), sub: fmt(signupTotal) + ' ' + t('in the last 12 weeks') });
    columnChart(c1.body, signups, t('new members'));
    c1.alt.appendChild(table([t('Week of'), t('New members')], signups.map(function (b) {
      return [b.start.toLocaleDateString(LOCALE, { day: 'numeric', month: 'short', year: 'numeric' }), fmt(b.value)];
    })));

    // 2. Applications per week.
    var appWeeks = weekly(apps);
    var appTotal = appWeeks.reduce(function (s, b) { return s + b.value; }, 0);
    var c2 = card(root, { title: t('Applications'), sub: fmt(appTotal) + ' ' + t('in the last 12 weeks') });
    columnChart(c2.body, appWeeks, t('applications'));
    c2.alt.appendChild(table([t('Week of'), t('Applications')], appWeeks.map(function (b) {
      return [b.start.toLocaleDateString(LOCALE, { day: 'numeric', month: 'short', year: 'numeric' }), fmt(b.value)];
    })));

    // 3. Pipeline and member mix.
    var stageCounts = STAGES.map(function (s, i) {
      return { name: s[1], slot: i + 1, value: apps.filter(function (a) { return String(a.status || 'PENDING').toUpperCase() === s[0]; }).length };
    });
    var roleCounts = ROLES.map(function (r, i) {
      return { name: r[1], slot: i + 1, value: users.filter(function (u) { return String(u.role || 'STUDENT').toUpperCase() === r[0]; }).length };
    });
    var openJobs = jobs.filter(function (j) { return String(j.status || 'ACTIVE').toUpperCase() === 'ACTIVE'; }).length;
    var decided = stageCounts[3].value + stageCounts[4].value;
    var c3 = card(root, { title: t('Where things stand'), sub: fmt(openJobs) + ' ' + t('open jobs') + ' · ' + (decided ? pctText(pct(stageCounts[3].value, decided)) + ' ' + t('of decisions were offers') : t('no decisions yet')) });
    segmented(c3.body, stageCounts, t('Application status'));
    segmented(c3.body, roleCounts, t('Members by role'));
    c3.alt.appendChild(table([t('Group'), t('Count'), t('Share')],
      stageCounts.map(function (p) { return [t('Application status') + ': ' + t(p.name), fmt(p.value), pctText(pct(p.value, apps.length))]; })
        .concat(roleCounts.map(function (p) { return [t('Members by role') + ': ' + t(p.name), fmt(p.value), pctText(pct(p.value, users.length))]; }))));

    // 4. Alumni by department (top 6 + other).
    var byDept = {};
    alumni.forEach(function (a) {
      var d = (a.department && a.department !== 'Belirtilmedi') ? a.department : 'Not listed';
      byDept[d] = (byDept[d] || 0) + 1;
    });
    var ranked = Object.keys(byDept).map(function (k) { return { name: k, value: byDept[k] }; })
      .sort(function (a, b) { return b.value - a.value || a.name.localeCompare(b.name); });
    var top = ranked.slice(0, 6);
    var rest = ranked.slice(6).reduce(function (s, r) { return s + r.value; }, 0);
    if (rest) top.push({ name: 'Other departments', value: rest, other: true });
    var mentors = alumni.filter(function (a) { return a.isMentor; }).length;
    var c4 = card(root, { title: t('Alumni by department'), sub: fmt(alumni.length) + ' ' + t('profiles') + ' · ' + fmt(mentors) + ' ' + t('open to mentoring') });
    rankedBars(c4.body, top, t('alumni'));
    c4.alt.appendChild(table([t('Department'), t('Alumni')], ranked.map(function (r) { return [t(r.name), fmt(r.value)]; })));
  }

  /* ------------------------------------------------------------ engagement report */
  // Activity rows: [key in report.activity, label]
  var ACTIVITY = [
    ['members', 'New members'], ['jobs', 'Jobs posted'], ['applications', 'Applications'],
    ['conversations', 'Conversations started'], ['messages', 'Message replies'], ['events', 'Events created'],
    ['rsvps', 'Event RSVPs'], ['groupPosts', 'Group posts'], ['mentorshipRequests', 'Mentorship requests'],
    ['mentorshipsAccepted', 'Mentorships accepted'], ['referralRequests', 'Referral requests'],
    ['referralsReferred', 'Referrals made'], ['invitationsSent', 'Invitations sent'], ['invitationsAccepted', 'Invitations accepted']
  ];

  function change(cur, prev) {
    if (!prev) return cur ? t('new this period') : '–';
    var d = Math.round(((cur - prev) / prev) * 100);
    return (d > 0 ? '▲ +' : d < 0 ? '▼ ' : '') + pctText(d);
  }

  function tile(root, label, value, note) {
    var b = el('div', { class: 'eng-tile' });
    b.appendChild(el('span', null, label));
    b.appendChild(el('strong', null, value));
    if (note) b.appendChild(el('small', null, note));
    root.appendChild(b);
  }

  function renderEngagement(root, r) {
    if (!root || !r) return;
    state.report = r;
    LOCALE = document.documentElement.lang || 'en';
    root.textContent = '';
    var m = r.members, a = r.activity;
    var periodText = t('last ' + r.period + ' days');

    var tiles = el('div', { class: 'eng-tiles' });
    tile(tiles, t('Members'), fmt(m.total), '+' + fmt(m.newInPeriod) + ' ' + periodText);
    tile(tiles, t('Active members'), fmt(m.activeInPeriod), pctText(pct(m.activeInPeriod, m.total)) + ' · ' + periodText);
    tile(tiles, t('Active this week'), fmt(m.active7), pctText(pct(m.active7, m.total)) + ' ' + t('of members'));
    tile(tiles, t('Email confirmed'), fmt(m.emailConfirmed), pctText(pct(m.emailConfirmed, m.total)) + ' ' + t('of members'));
    tile(tiles, t('Verified graduates'), fmt(m.verifiedGraduates), fmt(m.mentors) + ' ' + t('open to mentoring'));
    var rate = function (v) { return v == null ? '–' : pctText(v); };
    tile(tiles, t('Invitations accepted'), rate(r.rates.invitationAcceptance), fmt(a.invitationsAccepted.current) + ' / ' + fmt(a.invitationsSent.current));
    tile(tiles, t('Mentorship requests accepted'), rate(r.rates.mentorshipAcceptance), fmt(a.mentorshipsAccepted.current) + ' / ' + fmt(a.mentorshipRequests.current));
    tile(tiles, t('Referral requests that led to a referral'), rate(r.rates.referralSuccess), fmt(a.referralsReferred.current) + ' / ' + fmt(a.referralRequests.current));
    root.appendChild(tiles);

    var grid = el('div', { class: 'insights eng-grid' });
    root.appendChild(grid);

    // Activity against the period before (a table is the clearest form for 14 measures).
    var act = el('section', { class: 'viz-card viz-wide' });
    var head = el('div', { class: 'viz-head' });
    var titles = el('div');
    titles.appendChild(el('h3', null, t('Member activity')));
    titles.appendChild(el('p', { class: 'viz-sub' }, periodText + ' ' + t('compared with the period before')));
    head.appendChild(titles); act.appendChild(head);
    var rows = ACTIVITY.map(function (x) { var v = a[x[0]] || { current: 0, previous: 0 }; return [t(x[1]), fmt(v.current), fmt(v.previous), change(v.current, v.previous)]; });
    var tbl = table([t('Measure'), t('This period'), t('Period before'), t('Difference')], rows);
    tbl.classList.add('eng-table');
    act.appendChild(tbl);
    grid.appendChild(act);

    var weeks = (r.series || []).map(function (w) { return { start: new Date(w.week + 'T00:00:00'), w: w }; });
    function weeklyCard(key, title, noun) {
      var buckets = weeks.map(function (x) { return { start: x.start, value: x.w[key] }; });
      var total = buckets.reduce(function (s, b) { return s + b.value; }, 0);
      var c = card(grid, { title: t(title), sub: fmt(total) + ' ' + t('in the last ' + buckets.length + ' weeks') });
      columnChart(c.body, buckets, t(noun));
      c.alt.appendChild(table([t('Week of'), t(title)], buckets.map(function (b) {
        return [b.start.toLocaleDateString(LOCALE, { day: 'numeric', month: 'short', year: 'numeric' }), fmt(b.value)];
      })));
    }
    weeklyCard('messages', 'Messages per week', 'messages');
    weeklyCard('groupPosts', 'Group posts per week', 'group posts');

    function topCard(list, title, noun, sub) {
      var rowsTop = (list || []).map(function (x) { return { name: String(x.label), value: x.count }; });
      var c = card(grid, { title: t(title), sub: sub });
      rankedBars(c.body, rowsTop, t(noun));
      c.alt.appendChild(table([t(title), t('Count')], rowsTop.map(function (x) { return [x.name, fmt(x.value)]; })));
    }
    topCard(r.top.companies, 'Where graduates work', 'graduates', t('Top companies on alumni profiles'));
    topCard(r.top.classes, 'Graduating classes', 'graduates', t('Alumni profiles by year'));
    topCard(r.top.cities, 'Cities', 'graduates', t('Where alumni live'));
    topCard(r.top.groups, 'Most active groups', 'posts', t('Posts') + ', ' + periodText);
  }

  var resizeTimer;
  window.addEventListener('resize', function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      if (state.data) render(state.data);
      var er = document.getElementById('engagementReport');
      if (state.report && er && er.offsetParent) renderEngagement(er, state.report);
    }, 150);
  });

  global.AdminInsights = { render: render, renderEngagement: renderEngagement };
})(window);
