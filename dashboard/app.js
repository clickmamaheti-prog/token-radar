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

  /* ---------- helpers: no clock, no random, no locale formatting ---------- */
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function clamp(n, lo, hi) { return Math.min(hi, Math.max(lo, n)); }
  function usd(n) {
    if (n >= 1e12) return '$' + (n / 1e12).toFixed(2) + 'T';
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(2) + 'K';
    return '$' + String(Math.round(n));
  }
  function usdFull(n) {
    var s = String(Math.round(n));
    return '$' + s.replace(/(\d)(?=(\d{3})+$)/g, '$1,');
  }
  function pct(n) { return (n >= 0 ? '+' : '') + n.toFixed(2) + '%'; }
  function mult(n) { return n.toFixed(4) + 'x'; }
  function growthPctOf(r) { return clamp(r.change_7d === null ? 0 : r.change_7d, -60, 120); }
  function growthMultOf(r) { return 1 + (growthPctOf(r) / 100) * 0.5; }
  function maturityMultOf(r) { return 0.6 + (clamp(ageForModel(r), 0, 1095) / 1095) * 0.4; }
  function ageForModel(r) { return r.age_days === null ? 365 : r.age_days; }

  /* ---------- Radar Score components (same rules as the model) ---------- */
  var logMin = Infinity, logMax = -Infinity;
  D.rows.forEach(function (r) {
    var l = Math.log10(r.implied_value_usd);
    if (l < logMin) logMin = l;
    if (l > logMax) logMax = l;
  });
  function scoreParts(r) {
    var value = logMax === logMin ? 35 / 2 : 35 * (Math.log10(r.implied_value_usd) - logMin) / (logMax - logMin);
    var growth = 20 * (growthPctOf(r) + 60) / 180;
    var maturity = 15 * Math.min(ageForModel(r), 1095) / 1095;
    var peer = r.peer_count >= 10 ? 15 : r.peer_count >= 5 ? 12 : r.peer_count >= 2 ? 8 : r.peer_count === 1 ? 4 : 0;
    var launch = r.launchability === 1 ? 15 : 2;
    return [
      ['Value (log implied)', value],
      ['Growth (7d, clamped)', growth],
      ['Maturity (age)', maturity],
      ['Peer quality', peer],
      ['Launchability', launch],
    ];
  }
  /* ---------- Confidence penalties (same rules as the model) ---------- */
  function confidenceParts(r) {
    var out = [];
    if (r.peer_count === 0) out.push(['No peer comparable (fallback multiple)', 25]);
    else if (r.peer_count === 1) out.push(['Only 1 peer comparable', 20]);
    else if (r.peer_count <= 4) out.push(['Only ' + r.peer_count + ' peer comparables', 10]);
    else if (r.peer_count <= 9) out.push([r.peer_count + ' peer comparables', 5]);
    if (r.peer_multiple_raw !== null && (r.peer_multiple_raw < 0.05 || r.peer_multiple_raw > 1.5)) {
      out.push(['Category median clamped to [0.05, 1.5]', 10]);
    }
    if (r.change_7d === null) out.push(['7d growth missing', 10]);
    else if (r.change_7d < -60 || r.change_7d > 120) out.push(['7d growth clamped', 5]);
    if (r.listed_at === null) out.push(['Listing date unknown (age unknown)', 10]);
    else if (r.age_days !== null && r.age_days < 30) out.push(['Age under 30 days', 10]);
    else if (r.age_days !== null && r.age_days < 90) out.push(['Age 30-89 days', 5]);
    if (r.launchability === 0.1) out.push(['Not a launch candidate (launchability 0.10)', 25]);
    return out;
  }
  /* ---------- Missing-data status (derived from the row, same rules as the model) ---------- */
  function missingParts(r) {
    var out = [
      ['mcap_usd', 'NOT_APPLICABLE'], ['gecko_id', 'NOT_APPLICABLE'], ['symbol', 'NOT_APPLICABLE'],
      ['fees_365d', 'FIELD_ABSENT'], ['revenue_365d', 'FIELD_ABSENT'],
      ['earnings_365d', 'FIELD_ABSENT'], ['token_holder_revenue_365d', 'FIELD_ABSENT'],
      ['active_users', 'FIELD_ABSENT'], ['total_users', 'FIELD_ABSENT'],
    ];
    if (r.change_7d === null) out.push(['change_7d', 'MISSING']);
    if (r.listed_at === null) out.push(['listed_at', 'MISSING']);
    return out;
  }
  /* ---------- Farm plan: same derivation as lib/model.ts ---------- */
  function chainOf(r) { return r.chains.length > 0 ? r.chains[0] : 'its main chain'; }
  function capitalFor(r) {
    if (r.tvl_usd >= 5000000000) return 250;
    if (r.tvl_usd >= 1000000000) return 150;
    if (r.tvl_usd >= 100000000) return 100;
    return 50;
  }
  function holdDaysFor(age) {
    if (age === null) return 30;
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
      { text: 'Set up a fresh wallet that holds only the funds you plan to farm, and store its seed phrase offline on paper.', cost: 'under $3 of gas for the first transaction', time: '5 minutes' },
      { text: action, cost: '$' + capital + ' of capital plus about $' + (capital >= 150 ? 8 : 4) + ' of gas', time: '15 minutes to set up' },
      { text: 'Do one qualifying action every week, such as a deposit, a borrow, a swap, or a vote in the protocol.', cost: 'about $2 of gas a week', time: '10 minutes a week' },
      { text: 'Hold the position for at least ' + hold + ' days so the activity shows up in more than one snapshot.', cost: 'the $' + capital + ' stays in the position', time: hold + ' days' },
      { text: 'Before you withdraw, open the protocol\'s own points or rewards page and claim only through the link it publishes, and never pay anyone to claim for you.', cost: 'no fee to check, and never pay to claim', time: '10 minutes' },
      { text: 'Write the wallet address, the dates, and every transaction hash in a farm log so you can repeat the position or unwind it cleanly.', cost: 'nothing but the log', time: '5 minutes' },
    ].map(stepText);
  }

  /* ---------- header + spotlight ---------- */
  var bySlug = {};
  D.rows.forEach(function (r) { bySlug[r.slug] = r; });
  var confs = D.rows.map(function (r) { return r.confidence; }).sort(function (a, b) { return a - b; });
  var medConf = confs[Math.floor(confs.length / 2)];
  var highConf = D.rows.filter(function (r) { return r.confidence >= 80; }).length;
  var maxImp = D.rows[0].implied_value_usd;
  function renderHeader() {
    document.getElementById('top').innerHTML =
      '<h1>Token Radar <span class="tag">model ' + esc(D.model_version) + ' &middot; snapshot ' + esc(D.as_of) + '</span></h1>' +
      '<p class="muted">Pre-token protocols ranked by implied value. ' +
      '<b>' + D.board_size + '</b> rows on the board &middot; <b>' + D.watchlist_size + '</b> watchlist &middot; ' +
      '<b>' + D.live_size + '</b> live tokens &middot; median confidence <b>' + medConf + '/100</b> &middot; ' +
      '<b>' + highConf + '</b> rows at confidence 80 or higher &middot; top implied value <b>' + usd(maxImp) + '</b> &middot; ' +
      'Watchlist floor <b>' + usd(D.floor_usd) + '</b> &middot; Source: DefiLlama sealed snapshot.</p>';
  }
  function renderSpotlight() {
    var html = D.rows.slice(0, 3).map(function (r) {
      return '<div class="card" data-slug="' + esc(r.slug) + '" tabindex="0">' +
        '<span class="rank">#' + r.rank + ' &middot; ' + esc(r.category || 'Uncategorized') + '</span>' +
        '<h3>' + esc(r.name) + '</h3>' +
        '<p class="fdv">' + usd(r.implied_value_usd) + ' base FDV</p>' +
        '<p class="conf">Confidence ' + r.confidence + '/100 &middot; Radar Score ' + r.radar_score.toFixed(1) +
        ' &middot; TVL ' + usd(r.tvl_usd) + '</p></div>';
    }).join('');
    document.getElementById('spotlight').innerHTML = '<h2>Top opportunities</h2><div class="cards">' + html + '</div>';
  }
  function renderMethod() {
    document.getElementById('method').innerHTML = '<h2>Methodology</h2>' +
      '<p>Implied value is the entry\u2019s own claim, computed only from the snapshot. It is a model, not a promise.</p>' +
      '<ol>' +
      '<li><b>Formula.</b> <code>implied = TVL &times; multiple &times; growth &times; maturity &times; launchability</code>, ' +
      'capped at $100T. Growth is <code>1 + clamp(change_7d, -60, 120) / 100 &times; 0.5</code>; ' +
      'maturity is <code>0.6 + min(age, 1095) / 1095 &times; 0.4</code> (age unknown counts as 365 days); ' +
      'launchability is 0.10 for a non-launch candidate, else 1.00. Bear and bull are the base value &times; 0.5 and &times; 1.5 ' +
      '(capture 0.25 / 0.50 / 0.75 as ratios against the 0.50 base).</li>' +
      '<li><b>Valuation anchor is mcap/TVL, not FDV/revenue.</b> The peer multiple is the median <code>mcap_usd / tvl_usd</code> ' +
      'over live-token protocols in the same category (mcap &gt; 0), clamped to [0.05, 1.5]; 0.25 when a category has no live ' +
      'comparable. The snapshot carries market cap, not fully diluted value, so every FDV here is an estimate anchored on mcap.</li>' +
      '<li><b>What the snapshot does not carry.</b> No fees, no revenue, no earnings, no users, and no TVL history: only current TVL ' +
      'plus one 7-day change window. Those fields are FIELD_ABSENT for every row, never silently zero. User activity is not measured.</li>' +
      '<li><b>Parent/child is not available.</b> The snapshot has no parent/child field, asset composition, or lineage, so no exposure ' +
      'graph can be built. Classification uses the house rule only (category plus name patterns: CEX, bridge, liquid staking, ' +
      'versioned names, exchange prefixes, wrapped/staked names). The model never sums TVL across rows.</li>' +
      '<li><b>Token capture is a scenario, not a probability or a fact.</b> Bear/base/bull assume the token captures 25%, 50% or 75% ' +
      'of the protocol-equivalent value. No tokenomics has been announced for these protocols; capture is unconfirmed for all 342 rows.</li>' +
      '<li><b>Snapshot and determinism.</b> Snapshot as_of 2026-11-14, model radar-3. Two runs of the model write byte-identical output: ' +
      'no clock, no random values, no locale-dependent formatting; ranks sort by implied value descending, ties by slug ascending.</li>' +
      '<li><b>Score is quality of opportunity; FDV is estimated valuation.</b> Rank #1 does not always carry the largest implied FDV ' +
      'in the sense of score: ranks are ordered by implied value, not by score. A row can score high on quality and still rank below ' +
      'a larger, weaker-evidenced protocol, and the other way round.</li>' +
      '<li><b>Total TVL snapshot is not a sum of unique exposure.</b> Listings can overlap and the snapshot carries no data to untangle ' +
      'them, so the snapshot total must not be read as unique underlying capital.</li>' +
      '<li><b>Ranking and the board.</b> 342 rows: every protocol in the snapshot that records no token (market cap, CoinGecko id and ' +
      'symbol all null), including all 40 watchlist slugs. Ranks are exactly 1..342 by implied value. ' +
      'The Live tab shows the top 24 live-token protocols by market cap; those values are the market\u2019s own, not the model\u2019s.</li>' +
      '</ol>';
  }

  /* ---------- controls, filtering, sorting ---------- */
  var state = { tab: 'pre', q: '', category: '', chain: '', watchOnly: false, sort: 'rank', dir: 'asc' };
  function uniqSorted(list) {
    var seen = {}, out = [];
    list.forEach(function (v) { if (v !== null && v !== undefined && v !== '' && !seen[v]) { seen[v] = true; out.push(v); } });
    return out.sort(function (a, b) { return a < b ? -1 : a > b ? 1 : 0; });
  }
  function renderControls() {
    var cats = uniqSorted(D.rows.map(function (r) { return r.category; }).concat(D.live.map(function (r) { return r.category; })));
    var chains = uniqSorted(D.rows.reduce(function (a, r) { return a.concat(r.chains); }, [])
      .concat(D.live.reduce(function (a, r) { return a.concat(r.chains); }, [])));
    var opt = function (v, cur) { return '<option value="' + esc(v) + '"' + (v === cur ? ' selected' : '') + '>' + esc(v) + '</option>'; };
    var sorts = [['rank', 'Rank'], ['implied', 'Implied value'], ['tvl', 'TVL'], ['growth', '7d growth'], ['age', 'Age'], ['score', 'Radar Score']];
    document.getElementById('controls').innerHTML =
      '<div class="tabs" role="group" aria-label="Board tab">' +
      '<button id="tab-pre" aria-pressed="' + (state.tab === 'pre') + '">Pre-token (' + D.board_size + ')</button>' +
      '<button id="tab-live" aria-pressed="' + (state.tab === 'live') + '">Live tokens (' + D.live_size + ')</button></div>' +
      '<div class="controls">' +
      '<div class="grow"><label for="q">Search name, slug, category or chain</label>' +
      '<input id="q" type="search" value="' + esc(state.q) + '" placeholder="Search"></div>' +
      '<div><label for="cat">Category</label><select id="cat"><option value="">All categories</option>' +
      cats.map(function (c) { return opt(c, state.category); }).join('') + '</select></div>' +
      '<div><label for="chn">Chain</label><select id="chn"><option value="">All chains</option>' +
      chains.map(function (c) { return opt(c, state.chain); }).join('') + '</select></div>' +
      '<label class="check"><input id="watch" type="checkbox"' + (state.watchOnly ? ' checked' : '') + '> Watchlist only</label>' +
      '<div><label for="sort">Sort by</label><select id="sort">' +
      sorts.map(function (o) { return opt(o[0], state.sort); }).join('') + '</select></div>' +
      '<button class="dirbtn" id="dir" title="Toggle sort direction">' + (state.dir === 'asc' ? 'Ascending' : 'Descending') + '</button>' +
      '</div>';
    document.getElementById('tab-pre').addEventListener('click', function () { setTab('pre'); });
    document.getElementById('tab-live').addEventListener('click', function () { setTab('live'); });
    document.getElementById('q').addEventListener('input', function (e) { state.q = e.target.value; writeHash(); renderTable(); });
    document.getElementById('cat').addEventListener('change', function (e) { state.category = e.target.value; writeHash(); renderTable(); });
    document.getElementById('chn').addEventListener('change', function (e) { state.chain = e.target.value; writeHash(); renderTable(); });
    document.getElementById('watch').addEventListener('change', function (e) { state.watchOnly = e.target.checked; writeHash(); renderTable(); });
    document.getElementById('sort').addEventListener('change', function (e) { state.sort = e.target.value; writeHash(); renderTable(); });
    document.getElementById('dir').addEventListener('click', function () {
      state.dir = state.dir === 'asc' ? 'desc' : 'asc'; writeHash(); renderControls(); renderTable();
    });
  }
  function setTab(t) { state.tab = t; writeHash(); renderControls(); renderTable(); }
  function matchQ(r, q) {
    if (!q) return true;
    var s = (r.name + ' ' + r.slug + ' ' + (r.category || '') + ' ' + r.chains.join(' ')).toLowerCase();
    return s.indexOf(q.toLowerCase()) >= 0;
  }
  function filtered() {
    if (state.tab === 'live') {
      return D.live.filter(function (r) {
        return matchQ(r, state.q) &&
          (!state.category || r.category === state.category) &&
          (!state.chain || r.chains.indexOf(state.chain) >= 0);
      });
    }
    return D.rows.filter(function (r) {
      return matchQ(r, state.q) &&
        (!state.category || r.category === state.category) &&
        (!state.chain || r.chains.indexOf(state.chain) >= 0) &&
        (!state.watchOnly || WATCH[r.slug]);
    });
  }
  function sortKey(r) {
    if (state.sort === 'implied') return r.implied_value_usd;
    if (state.sort === 'tvl') return r.tvl_usd;
    if (state.sort === 'growth') return r.change_7d === null ? -9999 : r.change_7d;
    if (state.sort === 'age') return r.age_days === null ? -1 : r.age_days;
    if (state.sort === 'score') return r.radar_score;
    return r.rank;
  }
  function sortRows(list) {
    return list.slice().sort(function (a, b) {
      var d = sortKey(a) - sortKey(b);
      if (d === 0) d = a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
      return state.dir === 'asc' ? d : -d;
    });
  }
  function flagHtml(flags, bad) {
    return flags.map(function (f) {
      return '<span class="flag' + (bad && f === 'NON_LAUNCH_CANDIDATE' ? ' bad' : '') + '">' + esc(f) + '</span>';
    }).join('');
  }
  function renderTable() {
    var list = sortRows(filtered());
    var shown = list.length;
    var total = state.tab === 'live' ? D.live_size : D.board_size;
    document.getElementById('count').textContent = shown + ' of ' + total + ' rows shown' +
      (state.tab === 'pre' && state.watchOnly ? ' (watchlist only)' : '') + '. Click a row for the evidence detail.';
    var html;
    if (state.tab === 'live') {
      html = '<table><thead><tr><th>#</th><th>Protocol</th><th>Category</th><th class="num">TVL</th>' +
        '<th class="num">Market cap</th><th class="num">Mcap / TVL</th><th class="num">7d</th></tr></thead><tbody>' +
        list.map(function (r, i) {
          var ratio = r.tvl_usd > 0 && r.mcap_usd !== null ? (r.mcap_usd / r.tvl_usd).toFixed(4) + 'x' : '—';
          return '<tr><td>' + (i + 1) + '</td><td class="name"><b>' + esc(r.name) + '</b><br><span class="muted">' + esc(r.slug) + '</span></td>' +
            '<td>' + esc(r.category || '—') + '</td><td class="num">' + usd(r.tvl_usd) + '</td>' +
            '<td class="num">' + (r.mcap_usd === null ? '—' : usd(r.mcap_usd)) + '</td>' +
            '<td class="num">' + ratio + '</td>' +
            '<td class="num">' + (r.change_7d === null ? '—' : pct(r.change_7d)) + '</td></tr>';
        }).join('') + '</tbody></table>';
    } else {
      html = '<table><thead><tr><th>Rank</th><th>Protocol</th><th>Category</th><th class="num">TVL</th>' +
        '<th class="num">Multiple</th><th class="num">7d</th><th class="num">Age</th><th class="num">Launch</th>' +
        '<th class="num">Base FDV</th><th class="num">Score</th><th class="num">Conf</th><th>Risk flags</th></tr></thead><tbody>' +
        list.map(function (r) {
          var multCell = mult(r.peer_multiple) + '<br><span class="muted">n=' + r.peer_count +
            (r.peer_multiple_raw === null ? ', fallback' : ', raw ' + r.peer_multiple_raw.toFixed(4) + 'x') + '</span>';
          var ageCell = r.age_days === null ? 'unknown' : r.age_days + 'd';
          var launchCell = r.launchability === 1 ? '1.00' : '0.10<br><span class="muted">' + esc(r.exclusion_reason || '') + '</span>';
          var barW = Math.round(100 * r.implied_value_usd / maxImp);
          return '<tr data-slug="' + esc(r.slug) + '"><td>' + r.rank + '</td>' +
            '<td class="name"><b>' + esc(r.name) + '</b>' + (WATCH[r.slug] ? '<span class="badge">WATCHLIST</span>' : '') +
            '<br><span class="muted">' + esc(r.slug) + '</span><div class="bar"><i style="width:' + barW + '%"></i></div></td>' +
            '<td>' + esc(r.category || '—') + '</td><td class="num">' + usd(r.tvl_usd) + '</td>' +
            '<td class="num">' + multCell + '</td>' +
            '<td class="num">' + (r.change_7d === null ? '—' : pct(r.change_7d)) + '</td>' +
            '<td class="num">' + ageCell + '</td><td class="num">' + launchCell + '</td>' +
            '<td class="num"><b>' + usd(r.implied_value_usd) + '</b></td>' +
            '<td class="num">' + r.radar_score.toFixed(1) + '</td>' +
            '<td class="num">' + r.confidence + '</td>' +
            '<td class="flags">' + flagHtml(r.risk_flags, true) + '</td></tr>';
        }).join('') + '</tbody></table>';
    }
    document.getElementById('table').innerHTML = html;
  }

  /* ---------- detail dialog: valuation decomposition, score, confidence, flags ---------- */
  var dlg = document.getElementById('dlg');
  var openSlug = null;
  function ordinal(n) {
    var s = ['th', 'st', 'nd', 'rd'], v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
  }
  function whyLine(r) {
    var s = 'Rank #' + r.rank + ' of ' + D.board_size + ' because ' + usd(r.tvl_usd) + ' of TVL at the ' +
      mult(r.peer_multiple) + ' ' + (r.category || 'category') + ' multiple (' +
      (r.peer_count === 0 ? 'no peers, fallback 0.25x' : r.peer_count + (r.peer_count === 1 ? ' peer' : ' peers') +
        (r.peer_multiple_raw !== null && (r.peer_multiple_raw < 0.05 || r.peer_multiple_raw > 1.5)
          ? ', clamped from raw ' + r.peer_multiple_raw.toFixed(4) + 'x' : '')) +
      ') times ' + growthMultOf(r).toFixed(4) + ' growth times ' + maturityMultOf(r).toFixed(4) +
      ' maturity times ' + r.launchability.toFixed(2) + ' launchability gives a base FDV of ' +
      usdFull(r.implied_value_usd) + ', the ' + (r.rank === 1 ? 'highest' : ordinal(r.rank) + ' highest') + ' on the board';
    if (r.launchability === 0.1) {
      s += '; launchability 0.10 (' + (r.exclusion_reason || 'non-launch candidate') +
        ') keeps it below where its TVL alone would put it';
    }
    return s + '.';
  }
  function recompute(r) {
    var v = r.tvl_usd * r.peer_multiple * growthMultOf(r) * maturityMultOf(r) * r.launchability;
    return Math.min(CAP, Math.max(1, Math.round(v)));
  }
  function openDetail(slug) {
    var r = bySlug[slug];
    if (!r) return;
    var rc = recompute(r);
    var diff = rc - r.implied_value_usd;
    var verdict = diff === 0
      ? '<span class="match">Match: the recomputed value equals the board value.</span>'
      : '<span class="mismatch">Mismatch: recomputed differs by ' + usdFull(diff) + ' from the board value.</span>';
    var parts = scoreParts(r);
    var pens = confidenceParts(r);
    var miss = missingParts(r);
    var steps = farmSteps(r).map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('');
    var multNote = r.peer_count === 0
      ? 'No live comparable in this category, so the global fallback 0.25x is used.'
      : 'Median mcap/TVL over ' + r.peer_count + ' live comparable' + (r.peer_count === 1 ? '' : 's') +
        ' in ' + esc(r.category || 'this category') + ': raw ' +
        (r.peer_multiple_raw === null ? '—' : r.peer_multiple_raw.toFixed(4) + 'x') +
        ' &rarr; used ' + mult(r.peer_multiple) +
        (r.multiple_source === 'category-median-clamped' ? ' (clamped to [0.05, 1.5])' : '') +
        '. Peers: ' + (r.peer_slugs.length ? r.peer_slugs.map(esc).join(', ') : 'none') + '.';
    dlg.innerHTML = '<div class="dlg-body">' +
      '<button class="dlg-close" id="dlg-close">Close</button>' +
      '<h2>' + esc(r.name) + '</h2>' +
      '<p class="meta">Rank ' + r.rank + ' of ' + D.board_size + ' &middot; ' + esc(r.slug) + ' &middot; ' +
      esc(r.category || 'Uncategorized') + ' &middot; ' + esc(r.chains.join(', ') || 'no chain listed') +
      ' &middot; records no token' + (WATCH[r.slug] ? ' &middot; watchlist' : '') + '</p>' +
      '<p class="why">' + esc(whyLine(r)) + '</p>' +
      '<h3>Valuation decomposition (model ' + esc(D.model_version) + ')</h3>' +
      '<table class="kv"><tr><th>Factor</th><th class="num">Value</th></tr>' +
      '<tr><td>TVL</td><td class="num">' + usdFull(r.tvl_usd) + '</td></tr>' +
      '<tr><td>Category multiple (' + r.peer_count + ' peer' + (r.peer_count === 1 ? '' : 's') +
      ', raw &rarr; used)</td><td class="num">' +
      (r.peer_multiple_raw === null ? '—' : r.peer_multiple_raw.toFixed(4) + 'x') + ' &rarr; ' + mult(r.peer_multiple) + '</td></tr>' +
      '<tr><td>Growth multiplier (7d ' + (r.change_7d === null ? 'missing, counted as 0' : pct(r.change_7d)) + ', clamped)</td><td class="num">' + growthMultOf(r).toFixed(4) + '</td></tr>' +
      '<tr><td>Maturity multiplier (age ' + (r.age_days === null ? 'unknown, counted as 365 days' : r.age_days + ' days') + ')</td><td class="num">' + maturityMultOf(r).toFixed(4) + '</td></tr>' +
      '<tr><td>Launchability' + (r.launchability === 0.1 ? ' (' + esc(r.exclusion_reason || '') + ')' : '') + '</td><td class="num">' + r.launchability.toFixed(2) + '</td></tr>' +
      '<tr><td>Capture (base scenario)</td><td class="num">0.50</td></tr>' +
      '<tr><td>Recomputed implied value</td><td class="num">' + usdFull(rc) + '</td></tr>' +
      '<tr><td>Board implied value (base FDV)</td><td class="num">' + usdFull(r.implied_value_usd) + '</td></tr></table>' +
      '<p>' + verdict + '</p>' +
      '<p class="muted">' + multNote + '</p>' +
      '<h3>FDV scenarios</h3>' +
      '<div class="scen"><div>Bear &middot; capture 0.25<b>' + usd(r.fdv_bear_usd) + '</b>' + usdFull(r.fdv_bear_usd) + '</div>' +
      '<div>Base &middot; capture 0.50<b>' + usd(r.implied_value_usd) + '</b>' + usdFull(r.implied_value_usd) + '</div>' +
      '<div>Bull &middot; capture 0.75<b>' + usd(r.fdv_bull_usd) + '</b>' + usdFull(r.fdv_bull_usd) + '</div></div>' +
      '<p class="note">Token capture unconfirmed &mdash; 25/50/75% are scenarios, not facts.</p>' +
      '<h3>Radar Score ' + r.radar_score.toFixed(1) + ' / 100</h3>' +
      '<table class="kv"><tr><th>Component (weight)</th><th class="num">Points</th></tr>' +
      parts.map(function (p) { return '<tr><td>' + esc(p[0]) + '</td><td class="num">' + p[1].toFixed(1) + '</td></tr>'; }).join('') +
      '</table><p class="muted">Components are rounded to one decimal; the score never determines rank. ' +
      'Score is quality of opportunity; FDV is estimated valuation.</p>' +
      '<h3>Confidence ' + r.confidence + ' / 100</h3>' +
      (pens.length
        ? '<table class="kv"><tr><th>Penalty</th><th class="num">Points</th></tr>' +
          pens.map(function (p) { return '<tr><td>' + esc(p[0]) + '</td><td class="num">&minus;' + p[1] + '</td></tr>'; }).join('') +
          '<tr><td><b>Confidence</b></td><td class="num"><b>' + r.confidence + '</b></td></tr></table>'
        : '<p>No penalties: full evidence for this row.</p>') +
      '<h3>Risk flags</h3>' +
      (r.risk_flags.length
        ? '<p>' + flagHtml(r.risk_flags, true) + '</p>' +
          (r.launchability === 0.1 ? '<p>Non-launch candidate: ' + esc(r.exclusion_reason || '') +
          '. Launchability 0.10 means the row keeps 10% of its economic value as a launch claim.</p>' : '')
        : '<p>No risk flags on this row.</p>') +
      '<h3>Missing data</h3>' +
      '<table class="kv"><tr><th>Field</th><th>Status</th></tr>' +
      miss.map(function (m) { return '<tr><td>' + esc(m[0]) + '</td><td>' + esc(m[1]) + '</td></tr>'; }).join('') +
      '</table><p class="muted">mcap_usd, gecko_id and symbol are NOT_APPLICABLE on every board row: ' +
      'a pre-token protocol records no token by definition. Fees, revenue, earnings, token-holder revenue and users ' +
      'are FIELD_ABSENT: the snapshot never carries them, for any row.</p>' +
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
  applyHash();
})();
