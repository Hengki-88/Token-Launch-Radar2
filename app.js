// Token Radar dashboard (radar-3). Reads window.RADAR from ../data.js and
// renders the ranked pre-token board, a live-token tab, category/search
// filters, and a per-protocol detail drawer with the model inputs, the
// low/base/high scenarios and the six-step farm plan. No network at all:
// every byte shown here arrived inside data.js.
(function () {
  'use strict';

  var radar = window.RADAR || { rows: [], live: [], methodology: [] };
  var state = {
    tab: 'pre',
    query: '',
    category: 'all',
    watchlistOnly: false,
    sort: 'rank',
    selected: null,
  };

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function money(value) {
    if (value === null || value === undefined) return '-';
    var abs = Math.abs(value);
    if (abs >= 1e9) return '$' + (value / 1e9).toFixed(2) + 'B';
    if (abs >= 1e6) return '$' + (value / 1e6).toFixed(1) + 'M';
    if (abs >= 1e3) return '$' + (value / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(value);
  }

  function pct(value) {
    if (value === null || value === undefined) return '-';
    var sign = value > 0 ? '+' : '';
    return sign + value.toFixed(1) + '%';
  }

  function rows() {
    return state.tab === 'pre' ? radar.rows : radar.live;
  }

  function categories() {
    var seen = {};
    rows().forEach(function (row) {
      seen[row.category] = true;
    });
    return Object.keys(seen).sort();
  }

  function visibleRows() {
    var query = state.query.trim().toLowerCase();
    var list = rows().filter(function (row) {
      if (state.category !== 'all' && row.category !== state.category) return false;
      if (state.watchlistOnly && !row.watchlist) return false;
      if (query === '') return true;
      var haystack = (row.name + ' ' + row.slug + ' ' + row.category + ' ' + row.chains.join(' ')).toLowerCase();
      return haystack.indexOf(query) !== -1;
    });
    var sorters = {
      rank: function (a, b) { return a.rank - b.rank; },
      value: function (a, b) { return b.implied_value_usd - a.implied_value_usd; },
      tvl: function (a, b) { return b.tvl_usd - a.tvl_usd; },
      growth: function (a, b) { return (b.change_7d || -999) - (a.change_7d || -999); },
      confidence: function (a, b) { return b.model.confidence - a.model.confidence; },
    };
    return list.sort(sorters[state.sort] || sorters.rank);
  }

  function header() {
    var wrap = el('header', 'hero');
    wrap.appendChild(el('p', 'eyebrow', 'make.fun bounty - token launch radar'));
    wrap.appendChild(el('h1', null, 'Pre-token protocols, ranked by implied launch value'));
    var sub = el('p', 'sub');
    sub.textContent =
      radar.rows.length + ' pre-token rows (' + radar.early_size + ' early finds), ' +
      radar.live_size + ' live-token peers scored, snapshot ' + radar.as_of +
      ' - ' + radar.source + '. Implied value is a model estimate, not a price.';
    wrap.appendChild(sub);
    return wrap;
  }

  function statCard(label, value, note) {
    var card = el('div', 'stat');
    card.appendChild(el('span', 'stat-label', label));
    card.appendChild(el('strong', 'stat-value', value));
    card.appendChild(el('span', 'stat-note', note));
    return card;
  }

  function stats() {
    var wrap = el('section', 'stats');
    var top = radar.rows[0];
    var totalValue = radar.rows.reduce(function (sum, row) {
      return sum + row.implied_value_usd;
    }, 0);
    var watched = radar.rows.filter(function (row) { return row.watchlist; }).length;
    wrap.appendChild(statCard('Board', String(radar.rows.length), watched + ' watchlist + ' + radar.early_size + ' early'));
    wrap.appendChild(statCard('Implied value, board', money(totalValue), 'sum of model estimates'));
    wrap.appendChild(statCard('Top signal', top ? top.name : '-', top ? money(top.implied_value_usd) + ' implied' : ''));
    wrap.appendChild(statCard('Live peers', String(radar.live_size), 'protocols the model learned from'));
    return wrap;
  }

  function controls(onChange) {
    var wrap = el('section', 'controls');

    var tabs = el('div', 'tabs');
    [['pre', 'Pre-token board'], ['live', 'Live-token peers']].forEach(function (pair) {
      var button = el('button', 'tab' + (state.tab === pair[0] ? ' active' : ''), pair[1]);
      button.type = 'button';
      button.addEventListener('click', function () {
        state.tab = pair[0];
        state.category = 'all';
        state.selected = null;
        onChange();
      });
      tabs.appendChild(button);
    });
    wrap.appendChild(tabs);

    var search = el('input', 'search');
    search.type = 'search';
    search.placeholder = 'Search name, category or chain...';
    search.value = state.query;
    search.setAttribute('aria-label', 'Search protocols');
    search.addEventListener('input', function () {
      state.query = search.value;
      onChange(true);
    });
    wrap.appendChild(search);

    var select = el('select', 'select');
    select.setAttribute('aria-label', 'Filter by category');
    var all = el('option', null, 'All categories');
    all.value = 'all';
    select.appendChild(all);
    categories().forEach(function (category) {
      var option = el('option', null, category);
      option.value = category;
      select.appendChild(option);
    });
    select.value = state.category;
    select.addEventListener('change', function () {
      state.category = select.value;
      onChange();
    });
    wrap.appendChild(select);

    var sort = el('select', 'select');
    sort.setAttribute('aria-label', 'Sort rows');
    [['rank', 'Sort: rank'], ['value', 'Sort: implied value'], ['tvl', 'Sort: TVL'],
     ['growth', 'Sort: 7d growth'], ['confidence', 'Sort: confidence']].forEach(function (pair) {
      var option = el('option', null, pair[1]);
      option.value = pair[0];
      sort.appendChild(option);
    });
    sort.value = state.sort;
    sort.addEventListener('change', function () {
      state.sort = sort.value;
      onChange();
    });
    wrap.appendChild(sort);

    var label = el('label', 'check');
    var box = el('input');
    box.type = 'checkbox';
    box.checked = state.watchlistOnly;
    box.addEventListener('change', function () {
      state.watchlistOnly = box.checked;
      onChange();
    });
    label.appendChild(box);
    label.appendChild(document.createTextNode(' Watchlist only'));
    wrap.appendChild(label);
    return wrap;
  }

  function confidenceBadge(row) {
    var level = row.model.confidence >= 70 ? 'high' : row.model.confidence >= 45 ? 'mid' : 'low';
    return el('span', 'badge conf-' + level, row.model.confidence + ' conf');
  }

  function table(onSelect) {
    var list = visibleRows();
    var wrap = el('section', 'board-wrap');
    var caption = el('p', 'count', list.length + ' of ' + rows().length + ' rows shown - click a row for the detail and farm plan');
    wrap.appendChild(caption);
    var tableEl = el('table', 'board');
    var head = el('thead');
    var headRow = el('tr');
    ['#', 'Protocol', 'Category', 'Chains', 'TVL', '7d', 'Implied value', 'Multiple', 'Signal'].forEach(function (title) {
      headRow.appendChild(el('th', null, title));
    });
    head.appendChild(headRow);
    tableEl.appendChild(head);
    var body = el('tbody');
    list.forEach(function (row) {
      var tr = el('tr', 'row' + (state.selected === row.slug ? ' selected' : ''));
      tr.tabIndex = 0;
      tr.appendChild(el('td', 'rank', String(row.rank)));
      var nameCell = el('td', 'name');
      nameCell.appendChild(el('strong', null, row.name));
      if (row.watchlist) nameCell.appendChild(el('span', 'badge watch', 'watchlist'));
      nameCell.appendChild(el('span', 'slug', row.slug));
      tr.appendChild(nameCell);
      tr.appendChild(el('td', null, row.category));
      tr.appendChild(el('td', 'chains', row.chains.slice(0, 3).join(', ') + (row.chains.length > 3 ? ' +' + (row.chains.length - 3) : '')));
      tr.appendChild(el('td', 'num', money(row.tvl_usd)));
      var growth = el('td', 'num ' + ((row.change_7d || 0) >= 0 ? 'up' : 'down'), pct(row.change_7d));
      tr.appendChild(growth);
      tr.appendChild(el('td', 'num value', money(row.implied_value_usd)));
      tr.appendChild(el('td', 'num', row.model.peer_multiple.toFixed(2) + 'x'));
      var signal = el('td');
      signal.appendChild(confidenceBadge(row));
      tr.appendChild(signal);
      tr.addEventListener('click', function () { onSelect(row.slug); });
      tr.addEventListener('keydown', function (event) {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onSelect(row.slug);
        }
      });
      body.appendChild(tr);
    });
    if (list.length === 0) {
      var empty = el('tr');
      var cell = el('td', 'empty', 'No protocol matches this filter. Clear the search or pick another category.');
      cell.colSpan = 9;
      empty.appendChild(cell);
      body.appendChild(empty);
    }
    tableEl.appendChild(body);
    wrap.appendChild(tableEl);
    return wrap;
  }

  function fact(label, value) {
    var wrap = el('div', 'fact');
    wrap.appendChild(el('span', 'fact-label', label));
    wrap.appendChild(el('strong', 'fact-value', value));
    return wrap;
  }

  function detail(row, onClose) {
    var wrap = el('aside', 'drawer');
    var close = el('button', 'close', 'Close');
    close.type = 'button';
    close.addEventListener('click', onClose);
    wrap.appendChild(close);
    wrap.appendChild(el('p', 'eyebrow', '#' + row.rank + ' - ' + row.category));
    wrap.appendChild(el('h2', null, row.name));
    wrap.appendChild(el('p', 'sub', row.chains.join(', ') + ' - listed ' + (row.listed_at || 'unknown') + ' (' + row.age_days + ' days)'));

    var facts = el('div', 'facts');
    facts.appendChild(fact('TVL', money(row.tvl_usd)));
    facts.appendChild(fact('7d change', pct(row.change_7d)));
    facts.appendChild(fact('Implied value', money(row.implied_value_usd)));
    facts.appendChild(fact('Peer multiple', row.model.peer_multiple.toFixed(3) + 'x from ' + row.model.peer_count + ' peers'));
    facts.appendChild(fact('Growth adj.', row.model.growth_multiplier.toFixed(3) + 'x'));
    facts.appendChild(fact('Maturity adj.', row.model.maturity_multiplier.toFixed(3) + 'x'));
    facts.appendChild(fact('Confidence', row.model.confidence + ' / 100'));
    facts.appendChild(fact('Status', row.token_status + (row.watchlist ? ' - watchlist' : '')));
    wrap.appendChild(facts);

    wrap.appendChild(el('h3', null, 'Scenarios'));
    var scenarios = el('div', 'scenarios');
    [['Low (p25 peers)', row.scenarios.low_usd], ['Base (median peers)', row.scenarios.base_usd],
     ['High (p75 peers)', row.scenarios.high_usd]].forEach(function (pair) {
      var card = el('div', 'scenario');
      card.appendChild(el('span', 'stat-label', pair[0]));
      card.appendChild(el('strong', 'stat-value', money(pair[1])));
      scenarios.appendChild(card);
    });
    wrap.appendChild(scenarios);

    if (row.farm_steps.length > 0) {
      wrap.appendChild(el('h3', null, 'Farm plan'));
      var steps = el('ol', 'steps');
      row.farm_steps.forEach(function (step) {
        steps.appendChild(el('li', null, step));
      });
      wrap.appendChild(steps);
    } else {
      wrap.appendChild(el('p', 'sub', 'This token already trades, so there is nothing to farm; it is here as a peer the model learned from.'));
    }
    return wrap;
  }

  function methodology() {
    var wrap = el('section', 'method');
    wrap.appendChild(el('h2', null, 'How the radar scores'));
    var list = el('ul');
    (radar.methodology || []).forEach(function (line) {
      list.appendChild(el('li', null, line));
    });
    wrap.appendChild(list);
    wrap.appendChild(el('p', 'sub', 'Farm plans name their cost and time; airdrops are never guaranteed, and capital left in a position can lose value.'));
    return wrap;
  }

  function render(keepFocus) {
    var main = document.getElementById('board');
    var active = document.activeElement;
    var wasSearch = keepFocus && active && active.className === 'search';
    var caret = wasSearch ? active.selectionStart : null;
    main.textContent = '';
    main.setAttribute('aria-busy', 'false');
    main.appendChild(header());
    main.appendChild(stats());
    main.appendChild(controls(render));
    var layout = el('div', 'layout');
    layout.appendChild(table(function (slug) {
      state.selected = state.selected === slug ? null : slug;
      render();
    }));
    var selected = rows().filter(function (row) { return row.slug === state.selected; })[0];
    if (selected) {
      layout.appendChild(detail(selected, function () {
        state.selected = null;
        render();
      }));
    }
    main.appendChild(layout);
    main.appendChild(methodology());
    if (wasSearch) {
      var search = main.querySelector('.search');
      if (search) {
        search.focus();
        if (caret !== null) search.setSelectionRange(caret, caret);
      }
    }
  }

  render();
})();
