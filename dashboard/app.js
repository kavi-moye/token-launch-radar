// Token Launch Radar dashboard. Reads window.RADAR (written by main.ts beside dashboard/),
// renders the expected-value board, the comparables behind the model, filters, and a detail
// drawer with each protocol's score breakdown and farm plan. No network, no framework.
(function () {
  'use strict';
  var D = window.RADAR;
  if (!D) return;
  var app = document.getElementById('board');
  var params = new URLSearchParams(location.search);
  var state = {
    q: params.get('q') || '',
    category: params.get('category') || 'all',
    watchOnly: params.get('watch') === '1',
    minProb: parseFloat(params.get('minp') || '0'),
    tab: params.get('tab') || 'board',
    selected: params.get('slug') || null,
    show: 60,
  };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function usd(n) {
    if (n == null || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return '$' + Math.round(n);
  }
  function pct(n) {
    if (n == null || !isFinite(n)) return '—';
    return (n > 0 ? '+' : '') + n.toFixed(1) + '%';
  }
  function age(days) {
    if (days == null) return 'unknown';
    return days >= 365 ? (days / 365).toFixed(1) + 'y' : Math.round(days) + 'd';
  }

  var categories = [];
  D.rows.forEach(function (r) {
    var c = r.category || 'Uncategorised';
    if (categories.indexOf(c) < 0) categories.push(c);
  });
  categories.sort();

  function filtered() {
    return D.rows.filter(function (r) {
      if (state.watchOnly && !r.watchlist) return false;
      if (state.category !== 'all' && (r.category || 'Uncategorised') !== state.category) return false;
      if (r.launch_probability < state.minProb) return false;
      if (state.q && (r.name + ' ' + r.slug + ' ' + (r.category || '') + ' ' + r.chains.join(' ')).toLowerCase().indexOf(state.q.toLowerCase()) < 0) return false;
      return true;
    });
  }

  function bar(label, value, max, display) {
    var w = Math.max(2, Math.min(100, (value / max) * 100));
    return '<div class="bar-row"><span>' + esc(label) + '</span><div class="bar"><i style="width:' + w + '%"></i></div><b>' + esc(display) + '</b></div>';
  }

  function detail(r) {
    if (!r) return '';
    var steps = r.farm_steps.map(function (s, i) {
      return '<li><span class="step-n">' + (i + 1) + '</span><p>' + esc(s) + '</p></li>';
    }).join('');
    var flags = r.flags.length
      ? '<div class="flags"><h4>Risk flags</h4><ul>' + r.flags.map(function (f) { return '<li>' + esc(f) + '</li>'; }).join('') + '</ul></div>'
      : '';
    return '<aside class="drawer" aria-label="Protocol detail">' +
      '<button class="close" data-close aria-label="Close">×</button>' +
      '<div class="d-rank">Rank #' + r.rank + (r.watchlist ? ' · watchlist' : ' · early radar') + '</div>' +
      '<h2>' + esc(r.name) + '</h2>' +
      '<div class="d-sub">' + esc(r.category || 'Uncategorised') + ' · ' + esc(r.chains.join(', ') || 'chain n/a') + ' · listed ' + esc(r.listed_at || 'unknown') + ' (' + age(r.age_days) + ')</div>' +
      '<div class="d-grid">' +
        '<div><span>Expected value</span><b>' + usd(r.implied_value_usd) + '</b></div>' +
        '<div><span>Gross implied value</span><b>' + usd(r.gross_implied_value_usd) + '</b></div>' +
        '<div><span>Launch probability</span><b>' + Math.round(r.launch_probability * 100) + '%</b></div>' +
        '<div><span>TVL</span><b>' + usd(r.tvl_usd) + '</b></div>' +
        '<div><span>7d TVL change</span><b class="' + (r.change_7d < 0 ? 'neg' : 'pos') + '">' + pct(r.change_7d) + '</b></div>' +
        '<div><span>Category multiple</span><b>' + r.category_multiple.toFixed(3) + '× (' + r.comparable_count + ' comps)</b></div>' +
      '</div>' +
      '<h4>Score breakdown</h4>' +
      bar('Category multiple', r.category_multiple, 0.8, r.category_multiple.toFixed(3) + '× TVL') +
      bar('Momentum', r.momentum_multiplier, 1.3, r.momentum_multiplier.toFixed(3) + '×') +
      bar('Maturity', r.maturity_multiplier, 1, r.maturity_multiplier.toFixed(3) + '×') +
      bar('Chain breadth', r.breadth_multiplier, 1.2, r.breadth_multiplier.toFixed(3) + '×') +
      bar('Launch probability', r.launch_probability, 1, Math.round(r.launch_probability * 100) + '%') +
      '<p class="formula">Expected value = TVL × category multiple × momentum × maturity × breadth × P(launch). ' +
      'The multiple is the median market-cap/TVL of live-token protocols in this category in the same snapshot, ' +
      'shrunk toward the universe median (' + D.universe_median_multiple.toFixed(3) + '×) when comps are few.</p>' +
      flags +
      '<h4>Farm plan</h4><ol class="steps">' + steps + '</ol>' +
      '</aside>';
  }

  function render() {
    var rows = filtered();
    var totalEV = D.rows.reduce(function (a, r) { return a + r.implied_value_usd; }, 0);
    var top = D.rows[0];
    var compRows = D.comparables.map(function (c) {
      return '<tr><td>' + esc(c.category) + '</td><td>' + c.live_count + '</td><td>' + c.median_multiple.toFixed(3) + '×</td><td>' + c.applied_multiple.toFixed(3) + '×</td><td>' + Math.round(c.token_propensity * 100) + '%</td></tr>';
    }).join('');
    var bodyRows = rows.slice(0, state.show).map(function (r) {
      var evW = Math.max(2, (r.implied_value_usd / top.implied_value_usd) * 100);
      return '<tr data-slug="' + esc(r.slug) + '" class="' + (state.selected === r.slug ? 'sel' : '') + '">' +
        '<td class="rank">' + r.rank + '</td>' +
        '<td class="name"><b>' + esc(r.name) + '</b>' + (r.watchlist ? '<em>watchlist</em>' : '') + '<small>' + esc(r.chains.slice(0, 3).join(', ')) + (r.chains.length > 3 ? ' +' + (r.chains.length - 3) : '') + '</small></td>' +
        '<td>' + esc(r.category || '—') + '</td>' +
        '<td class="num">' + usd(r.tvl_usd) + '</td>' +
        '<td class="num ' + (r.change_7d < 0 ? 'neg' : 'pos') + '">' + pct(r.change_7d) + '</td>' +
        '<td class="num">' + usd(r.gross_implied_value_usd) + '</td>' +
        '<td class="num"><span class="prob"><i style="width:' + Math.round(r.launch_probability * 100) + '%"></i></span>' + Math.round(r.launch_probability * 100) + '%</td>' +
        '<td class="num ev">' + usd(r.implied_value_usd) + '<span class="evbar"><i style="width:' + evW + '%"></i></span></td>' +
        '</tr>';
    }).join('');
    var liveRows = D.live.map(function (r) {
      return '<tr><td class="name"><b>' + esc(r.name) + '</b></td><td>' + esc(r.category || '—') + '</td><td class="num">' + usd(r.tvl_usd) + '</td><td class="num">' + usd(r.mcap_usd) + '</td><td class="num">' + (r.mcap_usd && r.tvl_usd ? (r.mcap_usd / r.tvl_usd).toFixed(2) + '×' : '—') + '</td><td class="num ' + (r.change_7d < 0 ? 'neg' : 'pos') + '">' + pct(r.change_7d) + '</td></tr>';
    }).join('');
    var selected = D.rows.filter(function (r) { return r.slug === state.selected; })[0];

    app.innerHTML =
      '<header><div class="brand"><span class="dot"></span>TOKEN LAUNCH RADAR</div>' +
      '<div class="meta">Snapshot ' + esc(D.as_of) + ' · model ' + esc(D.model_version) + ' · ' + esc(D.source) + '</div></header>' +
      '<section class="hero"><h1>Which pre-token protocols are worth farming?</h1>' +
      '<p>Every protocol in the sealed DefiLlama snapshot with no token recorded, ranked by <b>expected value</b>: ' +
      'what a token would be worth at its category’s live comparable multiple, weighted by the probability it ever launches. ' +
      'Curator TVL that double-counts other protocols’ deposits is haircut, one-week TVL spikes are damped, and ' +
      'categories that monetise without a token are discounted. Click any row for the full breakdown and farm plan.</p>' +
      '<div class="stats">' +
        '<div><span>Protocols ranked</span><b>' + D.board_size + '</b><small>' + D.watchlist_size + ' watchlist + ' + D.early_size + ' early</small></div>' +
        '<div><span>Watchlist floor</span><b>' + usd(D.floor_usd) + '</b><small>TVL, pre-token, no wrapped/staked products</small></div>' +
        '<div><span>Universe median multiple</span><b>' + D.universe_median_multiple.toFixed(3) + '×</b><small>market cap / TVL, live-token protocols</small></div>' +
        '<div><span>Total expected value</span><b>' + usd(totalEV) + '</b><small>probability-weighted, whole board</small></div>' +
        '<div><span>Top signal</span><b>' + esc(top.name) + '</b><small>' + usd(top.implied_value_usd) + ' expected · ' + Math.round(top.launch_probability * 100) + '% launch odds</small></div>' +
      '</div></section>' +
      '<nav class="tabs"><button data-tab="board" class="' + (state.tab === 'board' ? 'on' : '') + '">Ranked board</button>' +
      '<button data-tab="method" class="' + (state.tab === 'method' ? 'on' : '') + '">Method &amp; comparables</button>' +
      '<button data-tab="live" class="' + (state.tab === 'live' ? 'on' : '') + '">Live-token comps</button></nav>' +
      (state.tab === 'method'
        ? '<section class="method"><h2>Method</h2>' +
          '<p><b>Gross implied value</b> = TVL × category multiple × momentum × maturity × chain breadth. The category multiple is the ' +
          'median market-cap/TVL ratio of that category’s live-token protocols in this same snapshot (ratios winsorised at 1.5×, ' +
          'thin categories shrunk toward the universe median). Risk Curators and Onchain Capital Allocators take a double-count ' +
          'haircut (0.35× / 0.45×) because their TVL is assets already counted on the markets they curate. Momentum is ' +
          '1 + 0.3·tanh(7d change / 25), so a one-week spike moves value by at most ±30%. Maturity rises with log age; breadth ' +
          'adds 2% per extra chain, capped at +20%.</p>' +
          '<p><b>Launch probability</b> starts from the category’s token propensity — the share of its protocols in the snapshot that ' +
          'already record a token — then adjusts for size, age window (6 months to 3 years launches most; 5+ years tokenless ' +
          'usually means never), momentum, breadth, and a discount for B2B curator/allocator models that often never tokenise.</p>' +
          '<p><b>Expected value</b> = gross × P(launch) is the ranking key and the board’s implied_value_usd; gross and probability ' +
          'are shown for every row so the ranking can be audited. No protocol is special-cased by name; every figure derives ' +
          'from the sealed snapshot alone. This is a ranking model, not financial advice: farming puts capital at smart-contract ' +
          'and market risk, and most pre-token protocols will never airdrop.</p>' +
          '<h3>Category comparables (live-token protocols in snapshot)</h3>' +
          '<table class="comp"><thead><tr><th>Category</th><th>Live comps</th><th>Median mcap/TVL</th><th>Applied multiple</th><th>Token propensity</th></tr></thead><tbody>' + compRows + '</tbody></table></section>'
        : state.tab === 'live'
        ? '<section><p class="note">The market’s own values: largest live-token protocols in the snapshot. These set the multiples above; they are never ranked on the board.</p>' +
          '<table><thead><tr><th>Protocol</th><th>Category</th><th class="num">TVL</th><th class="num">Market cap</th><th class="num">Mcap/TVL</th><th class="num">7d</th></tr></thead><tbody>' + liveRows + '</tbody></table></section>'
        : '<section class="controls">' +
          '<input id="q" type="search" placeholder="Search protocol, category, chain…" value="' + esc(state.q) + '">' +
          '<select id="cat"><option value="all">All categories</option>' + categories.map(function (c) {
            return '<option value="' + esc(c) + '"' + (state.category === c ? ' selected' : '') + '>' + esc(c) + '</option>';
          }).join('') + '</select>' +
          '<label><input id="watch" type="checkbox"' + (state.watchOnly ? ' checked' : '') + '> Watchlist only</label>' +
          '<label>Min launch odds <input id="minp" type="range" min="0" max="0.7" step="0.05" value="' + state.minProb + '"> <span>' + Math.round(state.minProb * 100) + '%</span></label>' +
          '<span class="count">' + rows.length + ' protocols</span></section>' +
          '<section class="board-wrap"><table><thead><tr><th>#</th><th>Protocol</th><th>Category</th><th class="num">TVL</th><th class="num">7d</th><th class="num">Gross implied</th><th class="num">P(launch)</th><th class="num">Expected value</th></tr></thead>' +
          '<tbody>' + bodyRows + '</tbody></table>' +
          (rows.length > state.show ? '<button class="more" data-more>Show more (' + (rows.length - state.show) + ' remaining)</button>' : '') +
          '</section>') +
      detail(selected) +
      '<footer>Built from the sealed snapshot only · deterministic, offline · not financial advice</footer>';
    app.setAttribute('aria-busy', 'false');
    bind();
  }

  function bind() {
    app.querySelectorAll('[data-tab]').forEach(function (b) {
      b.addEventListener('click', function () { state.tab = b.getAttribute('data-tab'); render(); });
    });
    app.querySelectorAll('tbody tr[data-slug]').forEach(function (tr) {
      tr.addEventListener('click', function () { state.selected = tr.getAttribute('data-slug'); render(); });
    });
    var close = app.querySelector('[data-close]');
    if (close) close.addEventListener('click', function () { state.selected = null; render(); });
    var more = app.querySelector('[data-more]');
    if (more) more.addEventListener('click', function () { state.show += 80; render(); });
    var q = document.getElementById('q');
    if (q) q.addEventListener('input', function () { state.q = q.value; state.show = 60; var pos = q.selectionStart; render(); var nq = document.getElementById('q'); nq.focus(); nq.setSelectionRange(pos, pos); });
    var cat = document.getElementById('cat');
    if (cat) cat.addEventListener('change', function () { state.category = cat.value; state.show = 60; render(); });
    var watch = document.getElementById('watch');
    if (watch) watch.addEventListener('change', function () { state.watchOnly = watch.checked; state.show = 60; render(); });
    var minp = document.getElementById('minp');
    if (minp) minp.addEventListener('input', function () { state.minProb = parseFloat(minp.value); state.show = 60; render(); });
  }

  render();
})();
