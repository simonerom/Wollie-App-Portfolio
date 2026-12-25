const $ = (id) => document.getElementById(id);
const page = $('page'),
  sheet = $('sheet'),
  who = Wollie.connections[0].id,
  allowed = new Set(Wollie.actions(who));
const preview = !!Wollie.connections[0].date;
let book,
  cur = 'eur',
  range = '30d',
  tab = 0,
  sequence = 0,
  writeBusy = false,
  filter = '',
  visibleSmall = false;
const palette = ['#6155d9', '#138d81', '#337bdd', '#bc6a19', '#8a59b2', '#506582'];
const el = (tag, cls = '', ...children) => {
  const e = document.createElement(tag);
  e.className = cls;
  e.append(...children.filter((c) => c !== null && c !== undefined && c !== false));
  return e;
};
const txt = (s, cls = '') => el('div', cls, s),
  small = (s) => el('small', '', s),
  bold = (s) => el('strong', '', s);
const box = (...x) => el('section', 'box', ...x),
  bar = (...x) => txtGroup('bar', ...x);
function txtGroup(cls, ...x) {
  return el('div', cls, ...x);
}
function button(label, fn, cls = '') {
  const e = el('button', cls, label);
  e.type = 'button';
  e.onclick = fn;
  return e;
}
function hostSettings(section, label) {
  const hint = small('');
  const open = button(label, async () => {
    try {
      await Wollie.requestSettings(who, section);
      hint.textContent = 'Tocca il pulsante nelle impostazioni di Wollie in alto per continuare.';
    } catch {
      hint.textContent = 'Apri le impostazioni di Portafoglio in Wollie. Non digitare mai le chiavi nella chat.';
    }
  });
  return el('div', '', open, hint);
}
function row(name, sub, value, hint, fn, icon) {
  const r = fn ? button('', fn, 'row') : txt('', 'row');
  r.replaceChildren(
    ...[
      icon,
      txtGroup('', bold(name), small(sub || '')),
      txtGroup('end', bold(value ?? ''), hint instanceof Node ? hint : small(hint || '')),
    ].filter(Boolean),
  );
  return r;
}
function coin(s, i) {
  const n = txt(s.slice(0, 2), 'coin');
  n.style.background = palette[i % palette.length];
  return n;
}
const fmt = (n, d = 8) =>
  Number.isFinite(n) ? n.toLocaleString('it-IT', { maximumFractionDigits: d }) : '—';
function money(n, c = cur) {
  if (!Number.isFinite(n)) return '—';
  return fmt(n, c === 'btc' ? 10 : Math.abs(n) < 1 ? 8 : 2) + ' ' + { usd: '$', eur: '€', btc: 'BTC' }[c];
}
function value(x) {
  return money(x.value?.[cur]);
}
function percent(n) {
  return txt(
    Number.isFinite(n) ? (n > 0 ? '+' : '') + fmt(n, 2) + '%' : '—',
    n > 0 ? 'up' : n < 0 ? 'down' : 'sub',
  );
}
const stamp = (x) =>
  x && Number.isFinite(Date.parse(x))
    ? new Date(x).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short' })
    : '—';
const status = (s) => ($('status').textContent = s);
const query = (route, args = {}) => Wollie.query(who, route, args);
const visible = (x) => visibleSmall || !x.small || x.quantity === 0;
function operation(name, label, fn) {
  return allowed.has(name) ? button(label, fn) : null;
}
function message(s) {
  return txt(s, 'hint');
}
function notice() {
  const issues = [];
  if (book.stale) issues.push('Alcuni prezzi sono salvati e potrebbero essere cambiati.');
  const missing = book.items.filter((x) => x.quantity > 0 && x.value?.[cur] == null).length;
  if (missing)
    issues.push(
      'Senza prezzo in ' + cur.toUpperCase() + ': ' + missing + '. Totale parziale o non disponibile.',
    );
  const incomplete = book.accounts.filter(
    (a) => a.kind === 'wallet' && (a.status !== 'ok' || a.reading || a.dropped || a.unlisted),
  );
  if (incomplete.length)
    issues.push(
      'Dati da verificare: ' + incomplete.map((a) => a.label).join(', ') + '. Apri Conti per i dettagli.',
    );
  if (book.overlapCount)
    issues.push('Possibili doppioni tra conti manuali e wallet: ' + book.overlapCount + '.');
  return issues.length ? message(issues.join(' ')) : null;
}
async function load() {
  const seq = ++sequence;
  status('Aggiorno i saldi…');
  $('refresh').disabled = true;
  page.inert = true;
  $('tabs').inert = true;
  try {
    const fresh = await query('assets');
    let next = fresh.next;
    const pages = new Set();
    while (next) {
      if (pages.has(next)) throw Error('Repeated page');
      pages.add(next);
      const part = await query('assets', { cursor: next });
      if (seq !== sequence) return;
      fresh.items.push(...part.items);
      next = part.next;
    }
    if (seq !== sequence) return;
    if (!book) cur = fresh.rules.currency;
    book = fresh;
    visibleSmall = !book.rules.hideSmall;
    status('');
    show(tab);
  } catch {
    if (seq === sequence)
      status(
        book
          ? 'Aggiornamento non riuscito. Stai vedendo la lettura precedente.'
          : 'Dati non disponibili. Verifica il collegamento e riprova.',
      );
  } finally {
    $('refresh').disabled = false;
    page.inert = false;
    $('tabs').inert = false;
  }
}
function show(index) {
  if (!book) return;
  sequence++;
  tab = index;
  $('tabs').replaceChildren(
    ...['Riepilogo', 'Monete', 'Conti', 'Regole'].map((s, i) =>
      button(s, () => show(i), i === tab ? 'on' : ''),
    ),
  );
  page.replaceChildren();
  const n = notice();
  if (n) page.append(n);
  if (!allowed.size) page.append(small('Sola consultazione.'));
  [overview, assets, accounts, rules][tab]();
}
function overview() {
  const currency = el('select');
  currency.style.width = 'auto';
  currency.setAttribute('aria-label', 'Valuta');
  for (const v of ['eur', 'usd', 'btc']) currency.add(new Option(v.toUpperCase(), v, false, v === cur));
  currency.onchange = () => {
    cur = currency.value;
    show(0);
  };
  const graph = txt(''),
    options = txt('', 'range');
  const change = percent(book.total?.change24h?.[cur]);
  const balances = box(
    bar(small('Valore stimato'), currency),
    txt(money(book.total?.[cur]), 'num'),
    txtGroup('line', change, small('nelle ultime 24 ore')),
    graph,
    options,
    small('Prezzi ' + stamp(book.asOf) + ' · Saldi ' + stamp(book.balancesAsOf)),
  );
  const parts = book.items
    .filter((x) => x.quantity > 0 && x.value?.usd > 0)
    .sort((a, b) => b.value.usd - a.value.usd);
  const stack = txt('', 'stack'),
    allocation = box(bar(el('h2', '', 'Distribuzione'), small('in USD')), stack);
  const total = book.total?.usd;
  if (total) {
    const values = parts.slice(0, 5).map((x) => [x.symbol, x.value.usd]);
    if (parts.length > 5) values.push(['Altre', parts.slice(5).reduce((a, b) => a + b.value.usd, 0)]);
    values.forEach(([s, v], i) => {
      const segment = txt('');
      segment.style.cssText = 'background:' + palette[i] + ';width:' + (v / total) * 100 + '%';
      stack.append(segment);
      allocation.append(
        row(
          s,
          '',
          fmt((v / total) * 100, 2) + '%',
          '',
          i < 5 ? () => detail(parts[i]) : () => show(1),
          coin(s, i),
        ),
      );
    });
  } else allocation.append(small('Nessuna quotazione disponibile.'));
  const top = box(
    bar(
      el('h2', '', 'In portafoglio'),
      button('Tutte le monete', () => show(1)),
    ),
  );
  book.items
    .filter((x) => x.quantity > 0 && visible(x))
    .slice(0, 5)
    .forEach((x, i) => top.append(assetRow(x, i)));
  if (!book.accounts.length)
    top.append(
      message('Aggiungi il tuo primo conto dalla sezione Conti.'),
      button('Vai ai conti', () => show(2)),
    );
  page.append(txtGroup('grid', balances, allocation), top);
  chart(graph, options);
}
async function chart(graph, options) {
  const seq = ++sequence;
  graph.replaceChildren(small('Carico lo storico…'));
  try {
    const h = await query('history', { currency: cur, range });
    if (seq !== sequence) return;
    range = h.range;
    options.replaceChildren(
      ...['24h', '7d', '30d', '90d', '180d', '1y', 'all'].map((r) => {
        const b = button(
          { all: 'Tutto', '1y': '1A' }[r] || r,
          () => {
            range = r;
            chart(graph, options);
          },
          r === range ? 'on' : '',
        );
        b.disabled = !h.available.includes(r);
        return b;
      }),
    );
    const p = h.points;
    if (p.length < 2) {
      graph.replaceChildren(message('Lo storico richiede almeno due rilevazioni complete.'));
      return;
    }
    const label = small(''),
      canvas = el('canvas');
    canvas.width = 1000;
    canvas.height = 320;
    canvas.setAttribute('aria-label', 'Andamento del portafoglio');
    graph.replaceChildren(canvas, label);
    const low = Math.min(...p.map((a) => a.v)),
      high = Math.max(...p.map((a) => a.v));
    const x = (a) => 12 + ((a.at - p[0].at) / Math.max(1, p.at(-1).at - p[0].at)) * 976;
    const y = (a) => (high === low ? 160 : 290 - ((a.v - low) / (high - low)) * 260);
    const ctx = canvas.getContext('2d');
    function paint(a) {
      label.textContent = stamp(new Date(a.at).toISOString()) + ' · ' + money(a.v);
      ctx.clearRect(0, 0, 1000, 320);
      const color = p.at(-1).v >= p[0].v ? '#119a84' : '#cf5361';
      ctx.beginPath();
      p.forEach((v, i) => (i ? ctx.lineTo(x(v), y(v)) : ctx.moveTo(x(v), y(v))));
      ctx.lineWidth = 5;
      ctx.strokeStyle = color;
      ctx.stroke();
      const g = ctx.createLinearGradient(0, 0, 0, 320);
      g.addColorStop(0, color + '50');
      g.addColorStop(1, color + '00');
      ctx.lineTo(988, 320);
      ctx.lineTo(12, 320);
      ctx.fillStyle = g;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(x(a), y(a), 9, 0, 7);
      ctx.fillStyle = color;
      ctx.fill();
    }
    canvas.onpointermove = canvas.onpointerdown = (e) => {
      const pos = (e.offsetX * 1000) / canvas.clientWidth;
      paint(p.reduce((a, b) => (Math.abs(x(a) - pos) < Math.abs(x(b) - pos) ? a : b)));
    };
    paint(p.at(-1));
  } catch {
    if (seq === sequence) graph.replaceChildren(message('Storico non disponibile per questo intervallo.'));
  }
}
function assetRow(x, i) {
  const note =
    x.quantity === 0
      ? 'Osservata'
      : x.value?.[cur] == null
        ? 'Prezzo assente'
        : x.saved
          ? 'Prezzo salvato'
          : null;
  return row(
    x.symbol,
    fmt(x.quantity, 12) + ' · ' + (x.name || x.coinId || x.symbol),
    x.quantity ? value(x) : money(x.price?.[cur]),
    note || percent(x.price?.change24h?.[cur]),
    () => detail(x),
    coin(x.symbol, i),
  );
}
function assets() {
  const area = txt(''),
    search = el('input');
  search.placeholder = 'Cerca per simbolo o nome';
  search.value = filter;
  const render = () => {
    filter = search.value;
    const rows = book.items.filter(
      (x) =>
        visible(x) && [x.symbol, x.name, x.coinId].join(' ').toLowerCase().includes(filter.toLowerCase()),
    );
    area.replaceChildren(...rows.map(assetRow));
    if (!rows.length) area.append(small('Nessuna moneta trovata.'));
  };
  search.oninput = render;
  render();
  page.append(
    box(
      bar(
        el('h2', '', 'Monete e osservate'),
        operation('follow_coin', '+ Segui', () =>
          edit('follow_coin', 'Segui una moneta', {}, [['symbol', 'Simbolo']]),
        ),
      ),
      search,
      area,
      button(visibleSmall ? 'Nascondi sotto 1 USD' : 'Mostra anche sotto 1 USD', () => {
        visibleSmall = !visibleSmall;
        show(1);
      }),
    ),
  );
}
async function detail(asset) {
  const seq = ++sequence;
  const back = button('‹ Indietro', () => show(tab));
  page.replaceChildren(back, message('Carico la moneta…'));
  try {
    const ref = { symbol: asset.symbol, coin: asset.coinId || '' },
      x = await query('asset', ref);
    if (seq !== sequence) return;
    const p = x.plan;
    const fields = [
      ['thesis', 'Tesi', p.thesis],
      ['wrong_if', 'Quando rivalutare', p.wrongIf],
      ['level', 'Livello USD', p.level],
      ['level_close', 'Chiusura', p.levelClose || '1d', ['4h', '1d']],
      ['size_rule', 'Dimensione', p.sizeRule],
      ['reentry_rule', 'Rientro', p.reentryRule],
    ];
    const plan = box(
      bar(
        el('h2', '', 'Piano'),
        operation('set_plan', 'Modifica', () =>
          edit('set_plan', 'Piano · ' + x.symbol, { ...ref, rev: p.at || 'none' }, fields),
        ),
      ),
    );
    fields.forEach(([, name, v]) => plan.append(row(name, '', v ?? '—')));
    const info = box(
      bar(el('h2', '', x.name || x.symbol), coin(x.symbol, 0)),
      txt(value(x), 'num'),
      row('Prezzo', stamp(x.priceAt), money(x.price?.[cur]), percent(x.price?.change24h?.[cur])),
      row('Quantità', x.symbol, fmt(x.quantity, 14)),
      row('Peso', '', fmt(x.sharePct, 2) + (x.sharePct == null ? '' : '%')),
    );
    if (x.note) info.append(small(x.note));
    if (x.distancePct != null) info.append(row('Distanza dal livello', '', fmt(x.distancePct, 2) + '%'));
    plan.append(hostSettings('plans', 'Gestisci i piani'));
    x.inAccounts.forEach((a) =>
      info.append(
        row(a.label, '', fmt(a.amount, 14), '', () =>
          account(book.accounts.find((b) => b.id === a.accountId)),
        ),
      ),
    );
    page.replaceChildren(back, txtGroup('grid', info, plan));
    if (x.market?.length) {
      const m = box(el('h2', '', 'Mercato'));
      for (const b of x.market) {
        if (b.type === 'text' || b.type === 'section') m.append(el('p', '', b.body || b.blurb || b.title));
        for (const item of b.items || []) m.append(row(item.label, item.caption, item.value, item.unit));
      }
      page.append(m);
    }
  } catch {
    if (seq === sequence)
      page.replaceChildren(back, message('Dettaglio non disponibile. Aggiorna il portafoglio.'));
  }
}
function accounts() {
  const list = box(
    bar(
      el('h2', '', 'Conti e wallet'),
      operation('add_account', '+ Conto manuale', () =>
        edit('add_account', 'Nuovo conto manuale', {}, [['label', 'Nome']]),
      ),
    ),
  );
  const search = el('input');
  search.placeholder = 'Cerca conto o rete';
  const area = txt('');
  function render() {
    area.replaceChildren();
    for (const a of book.accounts) {
      if (!(a.label + ' ' + a.chains.join(' ')).toLowerCase().includes(search.value.toLowerCase())) continue;
      area.append(
        row(
          a.label,
          a.kind === 'manual' ? 'Manuale' : a.chains.join(' · ').toUpperCase(),
          value(a),
          accountStatus(a),
          () => account(a),
        ),
      );
    }
    if (!area.childNodes.length) area.append(small('Nessun conto trovato.'));
  }
  search.oninput = render;
  render();
  list.append(
    search,
    area,
    hostSettings('accounts', 'Gestisci conti e wallet'),
  );
  page.append(list);
}
function accountStatus(a) {
  if (a.kind === 'manual') return 'Aggiornato ' + stamp(a.updatedAt);
  return (
    (a.reading
      ? 'Lettura in corso'
      : { ok: 'Letto', partial: 'Parziale', failed: 'Errore' }[a.status] || 'Da leggere') +
    ' · ' +
    stamp(a.readAt)
  );
}
async function account(a) {
  if (!a) return load();
  const seq = ++sequence,
    ref = { id: a.id, rev: a.updatedAt };
  const back = button('‹ Conti', () => show(2));
  const head = box(
    bar(
      el('h2', '', a.label),
      operation('rename_account', 'Rinomina', () =>
        edit('rename_account', 'Rinomina conto', ref, [['label', 'Nome', a.label]]),
      ),
    ),
    txt(value(a), 'num'),
    small(accountStatus(a)),
  );
  const actions = bar();
  const list = box(el('h2', '', 'Saldi'));
  const manual = (x = {}) =>
    edit('set_account_coin', 'Saldo · ' + a.label, ref, [
      ['symbol', 'Simbolo', x.symbol],
      ['amount', 'Nuova quantità totale (0 per rimuovere)', x.amount],
    ]);
  if (a.kind === 'manual')
    actions.append(...[operation('set_account_coin', '+ Saldo', () => manual())].filter(Boolean));
  else {
    const refresh = operation('refresh_account', 'Rileggi saldi', () =>
      edit('refresh_account', 'Rileggi · ' + a.label, ref, []),
    );
    if (refresh) actions.append(refresh);
    actions.append(button('Transazioni', () => transactions(a)));
    for (const [name, state] of Object.entries(a.coverage))
      head.append(
        small(
          name.toUpperCase() +
            ' · ' +
            (state.ok && !state.doubt ? 'Letta' : 'Da verificare') +
            ' · ' +
            stamp(state.at),
        ),
      );
    if (a.unlisted || a.dropped || a.unpriced)
      head.append(
        message(
          'Non quotate: ' +
            a.unpriced +
            ' · Non in elenco: ' +
            a.unlisted +
            ' · Oltre il limite: ' +
            a.dropped,
        ),
      );
  }
  page.replaceChildren(back, head, actions, list);
  try {
    let offset = 0;
    do {
      const data = await query('account', offset ? { id: a.id, offset } : { id: a.id });
      if (seq !== sequence) return;
      if (data.revision !== a.updatedAt || data.readAt !== a.readAt) throw Error();
      for (const x of data.items) {
        const asset = book.items.find((b) => b.coinId === x.coinId);
        const parts = Object.entries(x.byChain || {})
          .map(([k, v]) => k.toUpperCase() + ' ' + fmt(v, 12))
          .join(' · ');
        const price = asset?.price?.[cur];
        list.append(
          row(
            x.symbol || x.coinId,
            parts,
            fmt(x.amount, 14),
            money(price == null ? null : price * x.amount),
            a.kind === 'manual' && allowed.has('set_account_coin')
              ? () => manual(x)
              : asset
                ? () => detail(asset)
                : null,
          ),
        );
      }
      if (data.next != null && (!Number.isInteger(data.next) || data.next <= (offset ?? 0)))
        throw Error('Invalid balance page');
      offset = data.next;
    } while (offset != null);
    if (list.children.length === 1) list.append(small('Nessun saldo disponibile.'));
  } catch {
    if (seq === sequence)
      list.replaceChildren(message('Saldi non disponibili o cambiati. Aggiorna il portafoglio.'));
  }
}
function transactions(a) {
  const seq = ++sequence;
  const area = box(el('h2', '', 'Movimenti · ' + a.label)),
    result = box();
  const day = (t) => new Date(t).toISOString().slice(0, 10);
  const now = preview ? Date.parse(Wollie.connections[0].date) : Date.now();
  const inputs = {};
  for (const [key, label, options, v] of [
    ['chain', 'Rete', a.chains],
    ['category', 'Tipo', ['transactions', 'tokens', 'internal']],
    ['since', 'Dal giorno (UTC)', null, day(now - 30 * 86400000)],
    ['until', 'Prima del giorno (UTC)', null, day(now + 86400000)],
  ]) {
    const input = (inputs[key] = el(options ? 'select' : 'input'));
    if (options)
      for (const o of options)
        input.add(
          new Option(
            { transactions: 'Transazioni', tokens: 'Token', internal: 'Interne' }[o] || o.toUpperCase(),
            o,
          ),
        );
    else {
      input.type = 'date';
      input.value = v;
    }
    area.append(el('label', '', label, input));
  }
  const go = button('Cerca', () => read(null), 'primary');
  function filterChanged() {
    // A continuation belongs to exactly one network, category and UTC interval.
    result.replaceChildren();
    go.disabled = !inputs.since.value || !inputs.until.value || inputs.since.value >= inputs.until.value;
    if (go.disabled) result.append(message('Scegli una data finale successiva a quella iniziale.'));
  }
  for (const input of Object.values(inputs)) input.oninput = filterChanged;
  filterChanged();
  async function read(cursor) {
    const args = { id: a.id, ...Object.fromEntries(Object.entries(inputs).map(([k, n]) => [k, n.value])) };
    if (cursor) args.cursor = cursor;
    else result.replaceChildren();
    const wait = small('Leggo i movimenti…');
    result.append(wait);
    go.disabled = true;
    Object.values(inputs).forEach((i) => (i.disabled = true));
    try {
      const data = await query('transactions', args);
      if (seq !== sequence) return;
      if (data.status !== 'ok')
        return result.append(
          message(
            data.status === 'unsupported'
              ? 'Rete o tipo di movimento non supportato.'
              : 'Storico non disponibile. Nessun saldo viene dedotto.',
          ),
        );
      for (const x of data.items) {
        const info = { in: 'Entrata', out: 'Uscita', self: 'Interno' }[x.direction] || x.status;
        const changes = (x.balance_changes || [])
          .map((b) => b.raw_amount + ' ' + b.coin_type.split('::').pop() + ' (unità minime)')
          .join(' · ');
        result.append(
          row(
            stamp(x.at),
            info + ' · ' + x.hash.slice(0, 12) + '…',
            changes || [x.amount ?? x.net_amount ?? '—', x.symbol].join(' '),
            x.balance_changes_partial ? 'Parziale' : '',
          ),
        );
      }
      if (data.next) {
        const more = button('Continua la lettura', () => {
          more.remove();
          read(data.next);
        });
        result.append(more);
      } else
        result.append(
          small(
            data.complete
              ? result.children.length > 1
                ? 'Fine dei risultati per questo filtro.'
                : 'Nessun movimento per questo filtro.'
              : 'Lettura parziale.',
          ),
        );
    } catch {
      if (seq === sequence) result.append(message('Lettura interrotta. Riprova dalla prima pagina.'));
    } finally {
      go.disabled = false;
      wait.remove();
      Object.values(inputs).forEach((i) => (i.disabled = false));
    }
  }
  area.append(go, small('Ogni ricerca copre una rete e un tipo. Un trasferimento non implica uno scambio.'));
  page.replaceChildren(
    button('‹ ' + a.label, () => account(a)),
    area,
    result,
  );
}
function rules() {
  const r = book.rules;
  page.append(
    box(
      bar(
        el('h2', '', 'Regole personali'),
        operation('set_rules', 'Modifica', () =>
          edit('set_rules', 'Regole personali', { rev: r.revision }, [
            ['rules', 'Regole', r.text],
            ['news_wait_min', 'Attesa dopo le notizie (minuti)', r.newsWaitMin],
          ]),
        ),
      ),
      el('p', '', r.text || 'Nessuna regola impostata'),
      row('Attesa dopo le notizie', '', r.newsWaitMin == null ? '—' : r.newsWaitMin + ' min'),
      bar(
        small('Nascondi sotto 1 USD · ' + (r.hideSmall ? 'Sì' : 'No')),
        operation('set_small', 'Modifica filtro', () =>
          edit(
            'set_small',
            r.hideSmall ? 'Mostrare anche i piccoli importi?' : 'Nascondere le posizioni sotto 1 USD?',
            { hide: !r.hideSmall },
            [],
          ),
        ),
      ),
      hostSettings('credentials', 'Chiavi API · Blockscout e prezzi'),
      hostSettings('accounts', 'Gestisci conti e wallet'),
    ),
  );
}
function edit(op, title, params, fields) {
  if (writeBusy || !allowed.has(op)) return;
  $('heading').textContent = title;
  const area = $('fields');
  area.replaceChildren();
  const controls = [];
  for (const [k, label, v, options] of fields) {
    const e = el(
      options
        ? 'select'
        : ['thesis', 'wrong_if', 'rules', 'size_rule', 'reentry_rule'].includes(k)
          ? 'textarea'
          : 'input',
    );
    if (options) for (const o of options) e.add(new Option(o, o));
    e.name = k;
    e.value =
      typeof v === 'number'
        ? v.toLocaleString('en-US', { useGrouping: false, maximumSignificantDigits: 17 })
        : (v ?? '');
    e.maxLength = k === 'label' ? 40 : k === 'rules' ? 300 : k === 'symbol' ? 15 : 200;
    e.required = ['label', 'symbol', 'amount'].includes(k);
    if (['amount', 'level', 'news_wait_min'].includes(k)) e.inputMode = 'decimal';
    controls.push(e);
    area.append(el('label', '', label, e));
  }
  $('feedback').textContent = 'Esamina la proposta in Wollie prima di confermare.';
  $('send').onclick = async (e) => {
    e.preventDefault();
    if (writeBusy || !controls.every((c) => c.reportValidity())) return;
    const body = { ...params };
    for (const n of controls) body[n.name] = n.value.trim().replace(/[\r\n]+/g, ' ');
    writeBusy = true;
    $('send').disabled = true;
    $('cancel').disabled = true;
    try {
      const r = await Wollie.proposeService(who, op, body);
      if (r.saved !== false || r.status !== 'pending_confirmation') throw Error();
      sheet.close();
      status('Proposta in attesa. Tocca Esamina in Wollie, poi Aggiorna per rileggere i dati.');
    } catch {
      $('feedback').textContent =
        'Verifica i campi e le richieste in Oggi prima di riprovare. I dati potrebbero essere cambiati.';
    } finally {
      writeBusy = false;
      $('send').disabled = false;
      $('cancel').disabled = false;
    }
  };
  sheet.showModal();
}
sheet.oncancel = (e) => {
  if (writeBusy) e.preventDefault();
};
$('cancel').onclick = () => sheet.close();
if (preview) $('page').before(small('Anteprima · Dati simulati · Nessuna modifica reale'));
$('refresh').onclick = load;
load();
