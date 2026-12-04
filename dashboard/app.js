'use strict';
(function () {
  var D = window.RADAR;
  var CAP = 100000000000000;
  var WATCH = {};
  ['armitage-by-wintermute', 'axis', 'b14g', 'bittensor-dtao', 'clearstar', 'curvance',
   'doppler-finance', 'ember', 'firelight', 'galaxy-curation', 'gami-labs', 'gauntlet',
   'hive-protocol', 'hyperithm', 'infinifi', 'k3-capital', 'keyrock', 'lagoon',
   'lightning-network', 'lofty', 'mezo-earn', 'noble', 'nonce-capital', 'onre',
   'opentrade', 'plume-vaults', 'r25', 'reti-pooling', 'rockawayx', 'saturn',
   'steakhouse-financial', 'symbiotic', 'tori-finance', 'tulipa-capital', 'tydro',
   'upshift', 'usdd', 'valos', 'veda', 'yuzu-money'].forEach(function (s) { WATCH[s] = true; });

  /* ---------- small helpers ---------- */
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function usd(n) {
    if (n === null || n === undefined) return '—';
    var a = Math.abs(n);
    if (a >= 1e12) return '$' + (n / 1e12).toFixed(2) + 'T';
    if (a >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (a >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(n);
  }
  function usdFull(n) {
    if (n === null || n === undefined) return '—';
    return '$' + Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }
  function pct(n) {
    if (n === null || n === undefined) return '—';
    return (n > 0 ? '+' : '') + n.toFixed(1) + '%';
  }
  function clamp(n, lo, hi) { return Math.min(hi, Math.max(lo, n)); }

  /* ---------- model: same formula as lib/model.ts ---------- */
  function growthPctOf(r) {
    return clamp(r.change_7d === null || r.change_7d === undefined ? 0 : r.change_7d,
      D.model.growth_floor, D.model.growth_cap);
  }
  function maturityOf(r) {
    var age = r.age_days === null || r.age_days === undefined ? D.model.unknown_age_days : r.age_days;
    return D.model.maturity_floor +
      (clamp(age, 0, D.model.maturity_days) / D.model.maturity_days) * D.model.maturity_range;
  }
  /* The row's own category multiple, recovered from its stored figures:
     implied = tvl * multiple * growth * maturity, so multiple =
     implied / (tvl * growth * maturity). Displayed to 4 decimals. */
  function baseOf(r) {
    var g = 1 + (growthPctOf(r) / 100) * D.model.growth_weight;
    var m = maturityOf(r);
    var den = r.tvl_usd * g * m;
    if (!den) return D.model.base_multiple;
    return r.implied_value_usd / den;
  }
  /* Recompute one row's implied value. weight/base override the board's
     constants; with the defaults this must reproduce the stored value. */
  function recompute(r, weight, base) {
    var gp = growthPctOf(r);
    var gm = 1 + (gp / 100) * weight;
    var v = Math.min(CAP, Math.max(1, Math.round(r.tvl_usd * base * gm * maturityOf(r))));
    return { implied: v, growthPct: gp, growthMult: gm, maturity: maturityOf(r), base: base };
  }

  /* ---------- farm plan: mirrors lib/model.ts exactly ---------- */
  function chainOf(r) { return r.chains.length > 0 ? r.chains[0] : 'its main chain'; }
  function capitalFor(r) {
    if (r.tvl_usd >= 5000000000) return 250;
    if (r.tvl_usd >= 1000000000) return 150;
    if (r.tvl_usd >= 100000000) return 100;
    return 50;
  }
  function holdDaysFor(age) {
    if (age === null || age === undefined) return 30;
    if (age < 180) return 60;
    if (age < 365) return 45;
    return 30;
  }
  function actionFor(r, capital, chain) {
    var c = (r.category || '').toLowerCase();
    var name = r.name;
    if (c.indexOf('lend') >= 0 || c.indexOf('cdp') >= 0 || c.indexOf('collateral') >= 0) {
      return 'Supply $' + capital + ' of USDC to ' + name + ' on ' + chain + ' and leave the deposit earning.';
    }
    if (c.indexOf('dex') >= 0 || c.indexOf('yield') >= 0 || c.indexOf('farm') >= 0 || c.indexOf('leveraged') >= 0) {
      return 'Add $' + capital + ' of liquidity to ' + name + '\'s largest pool on ' + chain + ' and leave it staked.';
    }
    if (c.indexOf('bridge') >= 0) {
      return 'Bridge $' + capital + ' of USDC into ' + chain + ' through ' + name + ', then put the bridged funds to work in its app.';
    }
    if (c.indexOf('stak') >= 0 || c.indexOf('restak') >= 0) {
      return 'Stake $' + capital + ' of the chain\'s staking asset through ' + name + ' and hold on to the receipt token.';
    }
    if (c.indexOf('perpetual') >= 0 || c.indexOf('derivative') >= 0 || c.indexOf('options') >= 0) {
      return 'Deposit $' + capital + ' of USDC as margin on ' + name + ' and open one small hedged position.';
    }
    if (c.indexOf('prediction') >= 0) {
      return 'Fund your account with $' + capital + ' on ' + name + ' and take one market position you have researched.';
    }
    if (c.indexOf('curator') >= 0 || c.indexOf('allocator') >= 0) {
      return 'Deposit $' + capital + ' into a ' + name + ' vault on ' + chain + ' and hold the vault shares.';
    }
    if (c.indexOf('stable') >= 0) {
      return 'Mint or hold $' + capital + ' of the stable asset through ' + name + ' on ' + chain + '.';
    }
    if (c.indexOf('rwa') >= 0) {
      return 'Mint $' + capital + ' of the yield-bearing asset on ' + name + ' on ' + chain + ' and hold it.';
    }
    if (c.indexOf('insurance') >= 0) {
      return 'Buy $' + capital + ' of cover from ' + name + ' on ' + chain + ' and keep the policy active.';
    }
    return 'Deposit $' + capital + ' of USDC into ' + name + ' on ' + chain + ' and keep the position open.';
  }
  function stepText(step) {
    var s = step.text + ' Cost: ' + step.cost + '. Time: ' + step.time + '.';
    if (s.length > 600) s = s.slice(0, 597) + '...';
    if (s.length < 20) s = s + ' Keep the position open and check the protocol\'s own page.';
    return s;
  }
  function farmSteps(r) {
    var chain = chainOf(r);
    var capital = capitalFor(r);
    var hold = holdDaysFor(r.age_days);
    var action = actionFor(r, capital, chain);
    return [
      { text: 'Set up a fresh wallet that holds only the funds you plan to farm, and store its seed phrase offline on paper.',
        cost: 'under $3 of gas for the first transaction', time: '5 minutes' },
      { text: action,
        cost: '$' + capital + ' of capital plus about $' + (capital >= 150 ? 8 : 4) + ' of gas',
        time: '15 minutes to set up' },
      { text: 'Do one qualifying action every week, such as a deposit, a borrow, a swap, or a vote in the protocol.',
        cost: 'about $2 of gas a week', time: '10 minutes a week' },
      { text: 'Hold the position for at least ' + hold + ' days so the activity shows up in more than one snapshot.',
        cost: 'the $' + capital + ' stays in the position', time: hold + ' days' },
      { text: 'Before you withdraw, open the protocol\'s own points or rewards page and claim only through the link it publishes, and never pay anyone to claim for you.',
        cost: 'no fee to check, and never pay to claim', time: '10 minutes' },
      { text: 'Write the wallet address, the dates, and every transaction hash in a farm log so you can repeat the position or unwind it cleanly.',
        cost: 'nothing but the log', time: '5 minutes' },
    ].map(stepText);
  }

  /* ---------- state ---------- */
  var state = {
    tab: 'pre', q: '', category: '', chain: '', watchOnly: false,
    sort: 'rank', dir: 'asc',
    sbWeight: D.model.growth_weight, sbBase: null, sbActive: false,
  };
  var bySlug = {};
  D.rows.forEach(function (r) { bySlug[r.slug] = r; });

  function sandboxOn() {
    return state.sbActive && (state.sbWeight !== D.model.growth_weight || state.sbBase !== null);
  }
  function effImplied(r) {
    if (!sandboxOn()) return r.implied_value_usd;
    var base = state.sbBase === null ? baseOf(r) : state.sbBase;
    return recompute(r, state.sbWeight, base).implied;
  }

  /* ---------- header / spotlight / methodology ---------- */
  function renderHeader() {
    document.getElementById('top').innerHTML =
      '<h1>Token Radar<span class="dot">.</span></h1>' +
      '<p class="sub">Pre-token protocols ranked by implied value. Every protocol here records no token yet.</p>' +
      '<p class="meta">Snapshot <b>' + esc(D.as_of) + '</b> &middot; Model <b>' + esc(D.model_version) +
      '</b> &middot; <b>' + D.board_size + '</b> on the board &middot; <b>' + D.watchlist_size +
      '</b> watchlist &middot; <b>' + D.early_size + '</b> early &middot; <b>' + D.live_size +
      '</b> live tokens &middot; Watchlist floor <b>' + usd(D.floor_usd) + '</b> &middot; Source: DefiLlama sealed snapshot</p>';
  }
  function renderSpotlight() {
    var html = D.rows.slice(0, 3).map(function (r) {
      return '<article class="spot rank' + r.rank + '">' +
        '<span class="rank">Rank ' + r.rank + '</span>' +
        '<h3 class="name">' + esc(r.name) + '</h3>' +
        '<p class="cat">' + esc(r.category || 'Uncategorized') + ' &middot; ' + esc(r.chains.slice(0, 2).join(', ') || 'no chain listed') + '</p>' +
        '<p class="val">' + usd(r.implied_value_usd) + ' <small>implied</small></p>' +
        '<p class="tvl">TVL ' + usd(r.tvl_usd) + ' &middot; 7d <span class="' + (r.change_7d > 0 ? 'up' : r.change_7d < 0 ? 'down' : '') + '">' + pct(r.change_7d) + '</span></p>' +
        '<button data-slug="' + esc(r.slug) + '">View details</button>' +
        '</article>';
    }).join('');
    document.getElementById('spotlight').innerHTML = html;
  }
  function renderMethod() {
    var m = D.model;
    document.getElementById('method').innerHTML =
      '<h2>How the ranking works</h2>' +
      '<p><b>Formula.</b> <code>implied = TVL &times; category multiple &times; growth multiplier &times; maturity multiplier</code>, ' +
      'capped at $100T and at least $1. The category multiple is the median market-cap / TVL of live-token protocols in the ' +
      'same category, clamped to [0.05, 1.5]; ' + m.base_multiple.toFixed(2) + ' when a category has no live comps.</p>' +
      '<p><b>Growth.</b> 7d change clamped to [' + m.growth_floor + ', ' + m.growth_cap + ']%, then ' +
      '<code>1 + growth% &times; ' + m.growth_weight + '</code>. <b>Maturity.</b> <code>' + m.maturity_floor +
      ' + min(age, ' + m.maturity_days + ' days) / ' + m.maturity_days + ' &times; ' + m.maturity_range +
      '</code>; unknown age counts as ' + m.unknown_age_days + ' days.</p>' +
      '<p><b>Watchlist floor.</b> The ' + D.watchlist_size + ' watchlist protocols all clear ' + usd(D.floor_usd) +
      ' in TVL; the board also ranks every other protocol that records no token, 302 of them below the floor.</p>' +
      '<p><b>What this is.</b> Every protocol on the board records no token. ' +
      '<span class="promise">Implied value is a model, not a promise:</span> it is this entry\u2019s own claim ' +
      'about what a token could be worth, not a price, not a guarantee, and not a statement from any exchange or listing venue.</p>';
  }

  /* ---------- controls ---------- */
  function uniqSorted(list) {
    var seen = {}, out = [];
    list.forEach(function (v) { if (v !== null && v !== undefined && v !== '' && !seen[v]) { seen[v] = true; out.push(v); } });
    return out.sort();
  }
  function renderControls() {
    var cats = uniqSorted(D.rows.map(function (r) { return r.category; }).concat(D.live.map(function (r) { return r.category; })));
    var chains = uniqSorted(D.rows.reduce(function (a, r) { return a.concat(r.chains); }, [])
      .concat(D.live.reduce(function (a, r) { return a.concat(r.chains); }, [])));
    var opt = function (v, cur) { return '<option value="' + esc(v) + '"' + (v === cur ? ' selected' : '') + '>' + esc(v) + '</option>'; };
    document.getElementById('controls').innerHTML =
      '<div class="tabs" role="tablist">' +
        '<button class="plain" id="tab-pre" aria-pressed="' + (state.tab === 'pre') + '">Pre-token (' + D.board_size + ')</button>' +
        '<button class="plain" id="tab-live" aria-pressed="' + (state.tab === 'live') + '">Live tokens (' + D.live_size + ')</button>' +
      '</div>' +
      '<div class="field grow"><label for="q">Search</label>' +
      '<input id="q" type="search" placeholder="Name, slug, category or chain" value="' + esc(state.q) + '"></div>' +
      '<div class="field"><label for="cat">Category</label><select id="cat"><option value="">All categories</option>' +
        cats.map(function (c) { return opt(c, state.category); }).join('') + '</select></div>' +
      '<div class="field"><label for="chn">Chain</label><select id="chn"><option value="">All chains</option>' +
        chains.map(function (c) { return opt(c, state.chain); }).join('') + '</select></div>' +
      '<label class="check"><input id="watch" type="checkbox"' + (state.watchOnly ? ' checked' : '') + '> Watchlist only</label>' +
      '<div class="field"><label for="sort">Sort by</label><select id="sort">' +
        [['rank', 'Rank'], ['implied', 'Implied value'], ['tvl', 'TVL'], ['change', '7d change'], ['age', 'Age']]
          .map(function (o) { return opt(o[0], state.sort); }).join('') + '</select></div>' +
      '<button id="dir" title="Sort direction">' + (state.dir === 'asc' ? 'Ascending' : 'Descending') + '</button>';
    document.getElementById('tab-pre').addEventListener('click', function () { setTab('pre'); });
    document.getElementById('tab-live').addEventListener('click', function () { setTab('live'); });
    document.getElementById('q').addEventListener('input', function (e) { state.q = e.target.value; writeHash(); renderTable(); });
    document.getElementById('cat').addEventListener('change', function (e) { state.category = e.target.value; writeHash(); renderTable(); });
    document.getElementById('chn').addEventListener('change', function (e) { state.chain = e.target.value; writeHash(); renderTable(); });
    document.getElementById('watch').addEventListener('change', function (e) { state.watchOnly = e.target.checked; writeHash(); renderTable(); });
    document.getElementById('sort').addEventListener('change', function (e) { state.sort = e.target.value; writeHash(); renderTable(); });
    document.getElementById('dir').addEventListener('click', function () {
      state.dir = state.dir === 'asc' ? 'desc' : 'asc';
      writeHash(); renderControls(); renderTable();
    });
  }
  function setTab(t) {
    state.tab = t;
    if (t === 'live') state.watchOnly = false;
    writeHash(); renderControls(); renderTable();
  }

  /* ---------- sandbox ---------- */
  function renderSandbox() {
    var on = sandboxOn();
    var note = on
      ? 'Sandbox view: the implied column below is recomputed with growth weight ' + state.sbWeight +
        ' and base multiple ' + (state.sbBase === null ? 'per-row' : state.sbBase) +
        '. These are what-if numbers, not the board\u2019s values.'
      : 'Board values. Change a knob to recompute the implied column client-side; the board itself never changes.';
    document.getElementById('sandbox').innerHTML =
      '<h2>Model sandbox</h2>' +
      '<div class="row">' +
      '<div class="field"><label for="sbw">Growth weight</label>' +
      '<input id="sbw" type="number" step="0.05" min="0" max="2" value="' + state.sbWeight + '"></div>' +
      '<div class="field"><label for="sbb">Base multiple (blank = per-row)</label>' +
      '<input id="sbb" type="number" step="0.01" min="0.01" max="1.5" placeholder="per-row" value="' +
        (state.sbBase === null ? '' : state.sbBase) + '"></div>' +
      '<button id="sbreset">Reset to board model</button></div>' +
      '<p class="note' + (on ? ' sandbox-on' : '') + '">' + esc(note) + '</p>';
    document.getElementById('sbw').addEventListener('input', function (e) {
      var v = parseFloat(e.target.value);
      state.sbWeight = isFinite(v) ? v : D.model.growth_weight;
      state.sbActive = true; writeHash(); renderSandbox(); renderTable();
    });
    document.getElementById('sbb').addEventListener('input', function (e) {
      var v = parseFloat(e.target.value);
      state.sbBase = isFinite(v) ? v : null;
      state.sbActive = true; writeHash(); renderSandbox(); renderTable();
    });
    document.getElementById('sbreset').addEventListener('click', function () {
      state.sbWeight = D.model.growth_weight; state.sbBase = null; state.sbActive = false;
      writeHash(); renderSandbox(); renderTable();
    });
  }

  /* ---------- filtering + sorting ---------- */
  function matchQ(r, q) {
    if (!q) return true;
    var hay = (r.name + ' ' + r.slug + ' ' + (r.category || '') + ' ' + r.chains.join(' ')).toLowerCase();
    return hay.indexOf(q) >= 0;
  }
  function filtered() {
    var q = state.q.trim().toLowerCase();
    if (state.tab === 'live') {
      return D.live.filter(function (r) {
        return matchQ(r, q) &&
          (!state.category || r.category === state.category) &&
          (!state.chain || r.chains.indexOf(state.chain) >= 0);
      });
    }
    return D.rows.filter(function (r) {
      return matchQ(r, q) &&
        (!state.category || r.category === state.category) &&
        (!state.chain || r.chains.indexOf(state.chain) >= 0) &&
        (!state.watchOnly || WATCH[r.slug]);
    });
  }
  function sortKey(r) {
    if (state.tab === 'live') {
      if (state.sort === 'implied' || state.sort === 'rank') return r.mcap_usd || 0;
      if (state.sort === 'tvl') return r.tvl_usd;
      if (state.sort === 'change') return r.change_7d === null ? -1e18 : r.change_7d;
      return 0;
    }
    if (state.sort === 'implied' || state.sort === 'rank') return effImplied(r);
    if (state.sort === 'tvl') return r.tvl_usd;
    if (state.sort === 'change') return r.change_7d === null ? -1e18 : r.change_7d;
    if (state.sort === 'age') return r.age_days === null ? -1 : r.age_days;
    return r.rank;
  }
  function sortRows(list) {
    var dir = state.dir === 'asc' ? 1 : -1;
    var rankFirst = state.sort === 'rank' && state.dir === 'asc' && !sandboxOn() && state.tab === 'pre';
    return list.slice().sort(function (a, b) {
      var ka = sortKey(a), kb = sortKey(b);
      if (rankFirst) return a.rank - b.rank;
      if (ka !== kb) return (ka < kb ? -1 : 1) * dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  /* ---------- table ---------- */
  function renderTable() {
    var list = sortRows(filtered());
    var total = state.tab === 'live' ? D.live_size : D.board_size;
    var on = state.tab === 'pre' && sandboxOn();
    document.getElementById('count').textContent =
      list.length + ' of ' + total + ' rows shown' +
      (state.watchOnly && state.tab === 'pre' ? ' (watchlist only)' : '') +
      (on ? ' · sandbox view' : '');
    if (list.length === 0) {
      document.getElementById('table').innerHTML = '<p class="empty">No protocols match these filters.</p>';
      return;
    }
    var maxV = 0;
    list.forEach(function (r) {
      var v = state.tab === 'live' ? (r.mcap_usd || 0) : effImplied(r);
      if (v > maxV) maxV = v;
    });
    var head = state.tab === 'live'
      ? '<tr><th>#</th><th>Protocol</th><th>Category</th><th>Chains</th><th class="num">TVL</th><th class="num">7d</th><th class="num">Market cap</th></tr>'
      : '<tr><th>Rank</th><th>Protocol</th><th>Category</th><th>Chains</th><th class="num">TVL</th><th class="num">7d</th><th class="num">Age</th><th class="num">Implied value' + (on ? ' (sandbox)' : '') + '</th></tr>';
    var rows = list.map(function (r, i) {
      var nameCell = '<b>' + esc(r.name) + '</b><span class="slug">' + esc(r.slug) +
        (state.tab === 'pre' && WATCH[r.slug] ? '<span class="badge">WATCHLIST</span>' : '') + '</span>';
      var chg = r.change_7d === null ? '—' : '<span class="' + (r.change_7d > 0 ? 'up' : r.change_7d < 0 ? 'down' : '') + '">' + pct(r.change_7d) + '</span>';
      var chains = esc(r.chains.slice(0, 3).join(', ') || '—');
      if (state.tab === 'live') {
        return '<tr><td>' + (i + 1) + '</td><td class="name">' + nameCell + '</td><td>' + esc(r.category || '—') +
          '</td><td>' + chains + '</td><td class="num">' + usd(r.tvl_usd) + '</td><td class="num">' + chg +
          '</td><td class="num">' + usd(r.mcap_usd) + '</td></tr>';
      }
      var v = effImplied(r);
      var w = maxV > 0 ? Math.max(1, Math.round((v / maxV) * 100)) : 0;
      var age = r.age_days === null ? 'unknown' : r.age_days + 'd';
      return '<tr><td>' + r.rank + '</td><td class="name"><button class="rowbtn" data-slug="' + esc(r.slug) + '">' +
        esc(r.name) + '</button><span class="slug">' + esc(r.slug) +
        (WATCH[r.slug] ? '<span class="badge">WATCHLIST</span>' : '') + '</span></td><td>' + esc(r.category || '—') +
        '</td><td>' + chains + '</td><td class="num">' + usd(r.tvl_usd) + '</td><td class="num">' + chg +
        '</td><td class="num">' + age + '</td><td class="num">' + usd(v) +
        '<span class="bar"><i style="width:' + w + '%"></i></span></td></tr>';
    }).join('');
    document.getElementById('table').innerHTML = '<table>' + head + rows + '</table>';
  }

  /* ---------- detail dialog ---------- */
  var dlg = document.getElementById('dlg');
  var openSlug = null;
  function whyLine(r) {
    var idx = D.rows.indexOf(r);
    var above = idx > 0 ? D.rows[idx - 1] : null;
    var below = idx < D.rows.length - 1 ? D.rows[idx + 1] : null;
    var catRank = D.rows.filter(function (x) { return x.category === r.category; }).indexOf(r) + 1;
    var catN = D.rows.filter(function (x) { return x.category === r.category; }).length;
    var s = 'Rank ' + r.rank + ' of ' + D.board_size + ' because its implied value ' + usdFull(r.implied_value_usd) +
      ' is the ' + (r.rank === 1 ? 'highest' : ordinal(r.rank) + ' highest') + ' on the board';
    if (above) s += '; ' + usdFull(r.implied_value_usd - above.implied_value_usd) + ' below rank ' + above.rank + ' (' + above.name + ')';
    if (below) s += ' and ' + usdFull(r.implied_value_usd - below.implied_value_usd) + ' above rank ' + below.rank + ' (' + below.name + ')';
    s += '. Within ' + (r.category || 'its category') + ' it ranks ' + catRank + ' of ' + catN +
      ', driven by ' + usd(r.tvl_usd) + ' of TVL at a category multiple of ' + baseOf(r).toFixed(4) + '.';
    return s;
  }
  function ordinal(n) {
    var s = ['th', 'st', 'nd', 'rd'], v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
  }
  function openDetail(slug) {
    var r = bySlug[slug];
    if (!r) return;
    var rc = recompute(r, D.model.growth_weight, baseOf(r));
    var diff = rc.implied - r.implied_value_usd;
    var verdict = diff === 0
      ? '<span class="match">Match: the recomputed value equals the board value.</span>'
      : '<span class="mismatch">Mismatch: recomputed differs by ' + usdFull(diff) + ' from the board value.</span>';
    var steps = farmSteps(r).map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('');
    dlg.innerHTML = '<div class="dlg-body">' +
      '<button class="dlg-close" id="dlg-close">Close</button>' +
      '<h2>' + esc(r.name) + '</h2>' +
      '<p class="meta">Rank ' + r.rank + ' of ' + D.board_size + ' &middot; ' + esc(r.slug) + ' &middot; ' +
      esc(r.category || 'Uncategorized') + ' &middot; ' + esc(r.chains.join(', ') || 'no chain listed') +
      ' &middot; records no token</p>' +
      '<p class="why">' + esc(whyLine(r)) + '</p>' +
      '<h3>Model breakdown (model ' + esc(D.model_version) + ')</h3>' +
      '<table><tr><th>Input</th><th class="num">Value</th></tr>' +
      '<tr><td>TVL</td><td class="num">' + usdFull(r.tvl_usd) + '</td></tr>' +
      '<tr><td>Category multiple (recovered from this row)</td><td class="num">' + rc.base.toFixed(4) + '</td></tr>' +
      '<tr><td>7d change (clamped)</td><td class="num">' + pct(rc.growthPct) + '</td></tr>' +
      '<tr><td>Growth multiplier</td><td class="num">' + rc.growthMult.toFixed(4) + '</td></tr>' +
      '<tr><td>Maturity multiplier (age ' + (r.age_days === null ? 'unknown' : r.age_days + ' days') + ')</td><td class="num">' + rc.maturity.toFixed(4) + '</td></tr>' +
      '<tr><td>Recomputed implied value</td><td class="num">' + usdFull(rc.implied) + '</td></tr>' +
      '<tr><td>Board implied value</td><td class="num">' + usdFull(r.implied_value_usd) + '</td></tr></table>' +
      '<p>' + verdict + '</p>' +
      '<h3>Farm plan</h3><ol class="farm">' + steps + '</ol>' +
      '<p class="meta">The farm plan is derived from this protocol\u2019s own category, chains, TVL and age. ' +
      'Implied value is a model, not a promise.</p>' +
      '</div>';
    document.getElementById('dlg-close').addEventListener('click', function () { dlg.close(); });
    openSlug = slug;
    writeHash();
    if (!dlg.open) dlg.showModal();
  }
  dlg.addEventListener('close', function () {
    openSlug = null;
    writeHash();
  });
  document.addEventListener('click', function (e) {
    var t = e.target;
    while (t && t !== document) {
      if (t.getAttribute && t.getAttribute('data-slug')) { openDetail(t.getAttribute('data-slug')); return; }
      t = t.parentNode;
    }
  });

  /* ---------- hash deep links ---------- */
  function readHash() {
    var h = window.location.hash.replace(/^#/, '');
    var out = {};
    h.split('&').forEach(function (part) {
      var kv = part.split('=');
      if (kv[0]) out[kv[0]] = decodeURIComponent(kv[1] || '');
    });
    return out;
  }
  function writeHash() {
    var parts = [];
    if (openSlug) parts.push('p=' + encodeURIComponent(openSlug));
    if (state.tab !== 'pre') parts.push('tab=' + state.tab);
    if (state.q) parts.push('q=' + encodeURIComponent(state.q));
    if (state.category) parts.push('category=' + encodeURIComponent(state.category));
    if (state.chain) parts.push('chain=' + encodeURIComponent(state.chain));
    if (state.watchOnly) parts.push('watch=1');
    if (state.sort !== 'rank' || state.dir !== 'asc') parts.push('sort=' + state.sort + ':' + state.dir);
    var hash = parts.length ? '#' + parts.join('&') : '';
    if (window.location.hash !== hash) {
      try { window.history.replaceState(null, '', hash || window.location.pathname); } catch (e) { /* file: URLs vary */ }
    }
  }
  function applyHash() {
    var h = readHash();
    if (h.tab === 'live' || h.tab === 'pre') state.tab = h.tab;
    if (h.q !== undefined) state.q = h.q;
    if (h.category !== undefined) state.category = h.category;
    if (h.chain !== undefined) state.chain = h.chain;
    state.watchOnly = h.watch === '1';
    if (h.sort) {
      var sp = h.sort.split(':');
      if (sp[0]) state.sort = sp[0];
      if (sp[1] === 'asc' || sp[1] === 'desc') state.dir = sp[1];
    }
    renderControls();
    renderTable();
    if (h.p) openDetail(h.p);
    else if (dlg.open) dlg.close();
  }
  window.addEventListener('hashchange', applyHash);

  /* ---------- boot ---------- */
  renderHeader();
  renderSpotlight();
  renderMethod();
  renderSandbox();
  applyHash();
})();
