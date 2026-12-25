import { bech32 } from '@scure/base';
import { HERO_UI, MODULE_UI, readUi, REFRESH_PARAM, UI_PARAM } from '../contract.js';
import { plural, t } from './copy.js';
import { date, dayBefore, money, moneyChange, pct, plain, qty, stamp } from './format.js';
import { KNOWN } from './known.js';
import { FORCE_FLOOR_MS, keyTrouble, mayRecheck, MEMO_MS, PAGE_DEADLINE_MS, RESOLVE_DEADLINE_MS } from './quotes.js';
import { PLAN_STEPS, SKIPPABLE, usableKey } from './store.js';
import { PORTFOLIO_ICON, portfolioFields } from './surface.js';
import { CURRENCIES, PortfolioError, blank, checkApiKey, checkLevel, checkSymbol, keyTail, nextCur, readCur, } from './validate.js';
import { stableOf, valuate, valueOf } from './valuation.js';
import { CHAINS, shortAddress } from '../markets/wallets/chains.js';
import { checkAmount } from './accounts.js';
import { basisSince, defaultRange, enabledRanges, heroRange, heroSeries, latestBasis, LEGACY_RANGES, plotRange, RANGES, readRange, seriesFor, SPAN_MS, sparseIndices, unit, } from './history.js';
import { READ_RETRY_MS, within } from './reader.js';
import { basisOf, takeSnapshot } from './snapshot.js';
import { coinForManual } from './tools.js';
import { isSmall } from './small.js';
import { marketSymbol } from '../markets/coin.js';
import { marketBlocks } from './market.js';
const TOOL = 'portfolio';
const UI = MODULE_UI;
const EPOCH = '1970-01-01T00:00:00.000Z';
const STALE_NOTICE_MS = 3_600_000;
const READ_FRESH_MS = 2 * 3_600_000;
const RELOAD_WHILE_READING_MS = 4_000;
const RELOAD_OPEN_MS = 20_000;
const BTC_IDS = new Set(['bitcoin', 'wrapped-bitcoin', 'coinbase-wrapped-btc']);
const ETH_IDS = new Set(['ethereum', 'weth', 'staked-ether', 'wrapped-steth', 'rocket-pool-eth', 'coinbase-wrapped-staked-eth']);
function splitGroups(held) {
    const sum = { stable: 0, btc: 0, eth: 0, alt: 0 };
    for (const x of held) {
        if (x.sharePct === null || !(x.sharePct > 0))
            continue;
        const key = x.stable !== null ? 'stable'
            : x.coinId && BTC_IDS.has(x.coinId) ? 'btc' : x.coinId && ETH_IDS.has(x.coinId) ? 'eth' : 'alt';
        sum[key] += x.sharePct;
    }
    return ['stable', 'btc', 'eth', 'alt'].map((key) => ({ key, sharePct: sum[key] }));
}
const SHOWN = 40;
const OVERLAPS_NAMED = 10;
const WAIT_STEP = 'news_wait_min';
const KNOWN_IDS = new Set(Object.values(KNOWN).map((k) => k.id));
const NO_REV = 'none';
const PLAN_KEY = {
    thesis: 'thesis', wrong_if: 'wrongIf', level: 'level', size_rule: 'sizeRule', reentry_rule: 'reentryRule',
};
const STEP_FIELD = {
    thesis: 'thesisStep', wrong_if: 'wrongIfStep', level: 'levelStep', size_rule: 'sizeRuleStep',
    reentry_rule: 'reentryRuleStep',
};
function sym(v) {
    const s = typeof v === 'number' && Number.isFinite(v) ? String(v) : v;
    if (typeof s !== 'string')
        return null;
    try {
        return checkSymbol(s);
    }
    catch {
        return null;
    }
}
function io1Of(hex) {
    if (!/^0x[0-9a-fA-F]{40}$/.test(hex))
        return hex;
    const bytes = Uint8Array.from(hex.slice(2).match(/../g).map((b) => parseInt(b, 16)));
    return bech32.encode('io', bech32.toWords(bytes));
}
function stepOf(v) {
    return typeof v === 'string' && SKIPPABLE.includes(v) ? v : null;
}
function flag(v) {
    if (v === undefined || v === null || v === false)
        return false;
    const s = String(v).trim().toLowerCase();
    return s !== '' && s !== '0' && s !== 'false';
}
function maybeIn(lang, x, cur) {
    const a = cur === 'eur' ? x.eur : cur === 'btc' ? x.btc : x.usd;
    return a === null ? null : money(lang, a, cur);
}
function shown(lang, x, cur) {
    const a = maybeIn(lang, x, cur);
    return a === null ? { text: money(lang, x.usd, 'usd'), cur: 'usd' } : { text: a, cur };
}
function inCur(lang, x, cur) {
    return shown(lang, x, cur).text;
}
function dirOf(v) {
    const rounded = Number(Math.abs(v).toFixed(1));
    return rounded === 0 ? 'flat' : v > 0 ? 'up' : 'down';
}
function trendOf(lang, ch, cur) {
    const v = ch[cur];
    if (v === null || !Number.isFinite(v))
        return null;
    return { text: t(lang, 'change.24h', { pct: pct(lang, v, true) }), dir: dirOf(v) };
}
function toneOf(dir) {
    return dir === 'up' ? 'ok' : dir === 'down' ? 'danger' : undefined;
}
const signOf = (cur) => (cur === 'usd' ? '$' : cur === 'eur' ? '€' : '₿');
const legOf = (x, cur) => (cur === 'eur' ? x.eur : cur === 'btc' ? x.btc : x.usd);
function stale(params, now) {
    const drawn = params.rev;
    return drawn !== undefined && drawn !== null && String(drawn) !== (now ?? NO_REV);
}
function field(spec, value) {
    return {
        id: spec.id,
        kind: spec.kind,
        label: spec.label,
        ...(spec.required ? { required: true } : {}),
        ...(spec.hint ? { hint: spec.hint } : {}),
        ...(spec.max_len !== undefined ? { max_len: spec.max_len } : {}),
        ...(spec.min_value !== undefined ? { min_value: spec.min_value } : {}),
        ...(spec.max_value !== undefined ? { max_value: spec.max_value } : {}),
        ...(spec.options ? { options: spec.options.map(([v, l]) => ({ value: v, label: l })) } : {}),
        ...(value !== undefined && value !== null && value !== '' ? { value } : {}),
    };
}
function titleOf(h) {
    return h.name && h.name.toUpperCase() !== h.symbol ? `${h.symbol} · ${h.name}` : h.symbol;
}
function nextStep(plan, rules) {
    for (const s of PLAN_STEPS)
        if (plan[PLAN_KEY[s]] === null && !plan.skipped.includes(s))
            return s;
    if (rules.newsWaitMin === null && !plan.skipped.includes(WAIT_STEP))
        return WAIT_STEP;
    return null;
}
export function createPortfolioModule(deps) {
    const { store, quotes, clock, reader } = deps;
    const worth = async (force = false) => valuate(store, quotes, { deadlineMs: PAGE_DEADLINE_MS, clock, force, key: usableKey(await store.rules()) });
    function gone(lang) {
        return { ui: UI, tool: TOOL, view: 'coin', title: t(lang, 'view.coin'),
            blocks: [{ type: 'section', title: t(lang, 'view.coin') },
                { type: 'notice', text: t(lang, 'gone'), tone: 'warn' }] };
    }
    const badgeOf = (lang, x) => (x.answered === 0 ? t(lang, 'badge.no_plan') : x.answered < 5 ? t(lang, 'badge.plan', { n: x.answered }) : undefined);
    const keyOf = (x) => x.coinId ?? `sym:${x.symbol}`;
    const link = (x) => ({ view: 'coin', params: { coin: keyOf(x), symbol: x.symbol } });
    const heldWhere = (lang, x) => {
        const where = x.inAccounts.length === 1 ? x.inAccounts[0].label
            : x.inAccounts.length > 1 ? plural(lang, 'row.in_accounts', x.inAccounts.length) : null;
        return where ? `${qty(lang, x.quantity)} · ${where}` : qty(lang, x.quantity);
    };
    const titleWithPrice = (lang, x, cur) => {
        const price = x.price ? shown(lang, x.price, cur) : null;
        return price ? `${titleOf(x)} · ${price.text}` : titleOf(x);
    };
    const pegged = (x, cur) => x.stable === cur || (x.stable === 'usd' && cur === 'usd');
    const trendFor = (lang, x, cur) => {
        if (x.price === null)
            return null;
        const shownCur = shown(lang, x.price, cur).cur;
        return pegged(x, shownCur) ? null : trendOf(lang, x.price.change24h, shownCur);
    };
    function coinRow(lang, x, cur) {
        const badge = badgeOf(lang, x);
        const base = { id: keyOf(x), title: titleWithPrice(lang, x, cur), link: link(x), ...(badge ? { badge } : {}) };
        if (x.value === null)
            return { ...base, subtitle: `${heldWhere(lang, x)} · ${t(lang, 'row.unpriced')}`, meta: '—', tone: 'muted' };
        const trend = trendFor(lang, x, cur);
        return { ...base, subtitle: heldWhere(lang, x), meta: inCur(lang, x.value, cur),
            ...(trend ? { trend } : {}) };
    }
    function stableRow(lang, x, cur) {
        const base = { id: keyOf(x), title: titleWithPrice(lang, x, cur), link: link(x) };
        if (x.value === null)
            return { ...base, subtitle: `${heldWhere(lang, x)} · ${t(lang, 'row.unpriced')}`, meta: '—', tone: 'muted' };
        const trend = trendFor(lang, x, cur);
        return { ...base, subtitle: heldWhere(lang, x), meta: inCur(lang, x.value, cur),
            ...(trend ? { trend } : {}) };
    }
    function watchRow(lang, x, cur) {
        const parts = [t(lang, 'row.none_held')];
        if (x.stable === null) {
            if (x.price === null)
                parts.push(t(lang, 'row.unpriced'));
            parts.push(x.answered ? t(lang, 'row.plan', { n: x.answered }) : t(lang, 'row.no_plan'));
        }
        const trend = trendFor(lang, x, cur);
        return { id: keyOf(x), title: titleWithPrice(lang, x, cur), subtitle: parts.join(' · '),
            meta: '—', link: link(x), ...(trend ? { trend } : {}) };
    }
    function smallToggle(lang, hidden, usds) {
        if (!usds.length)
            return [];
        const n = usds.length, usd = money(lang, usds.reduce((sum, x) => sum + x, 0), 'usd');
        const form = n === 1 ? 'one' : 'other';
        return [{ id: 'hide-small', title: t(lang, 'row.hide_small'),
                subtitle: t(lang, `row.small_${hidden ? 'hidden' : 'shown'}.${form}`, { n, usd }),
                meta: t(lang, hidden ? 'row.hide_small.on' : 'row.hide_small.off'), tone: 'muted',
                action: { id: 'set_small', params: { hide: hidden ? '0' : '1' } } }];
    }
    function capped(lang, xs, cur, row) {
        const rows = xs.slice(0, SHOWN).map(row);
        const rest = xs.slice(SHOWN);
        if (rest.length) {
            const usd = rest.reduce((s, x) => s + (x.value?.usd ?? 0), 0);
            rows.push({ id: `more-${rows.length}`, title: plural(lang, 'row.more', rest.length),
                meta: money(lang, usd, 'usd'), tone: 'muted' });
        }
        return rows;
    }
    const chainName = (lang, a) => (a.chains.length > 1 ? t(lang, 'chain.evm', { n: a.chains.length })
        : a.chain === 'eth' ? t(lang, 'chain.eth') : a.chain ? CHAINS[a.chain].name : '');
    const addressShown = (a) => (a.address ? shortAddress(a.chain === 'iotex' ? io1Of(a.address) : a.address) : '');
    function readTrouble(lang, a, reading) {
        if (a.kind !== 'wallet')
            return null;
        if (reading)
            return t(lang, 'acct.reading', { stamp: stamp(lang, clock, store.now()) });
        const old = a.readAt === null || Date.parse(store.now()) - Date.parse(a.readAt) > READ_FRESH_MS;
        if (a.status === 'ok' && !old)
            return null;
        if (a.readAt === null && a.status === null)
            return t(lang, 'acct.never_read');
        const key = `code.${a.status === 'ok' ? 'old' : a.code ?? 'failed'}`;
        const why = t(lang, key) === key ? t(lang, 'code.failed') : t(lang, key);
        return a.readAt ? t(lang, 'acct.last_good', { why, stamp: stamp(lang, clock, a.readAt) }) : why;
    }
    function accountRow(lang, av, cur, reading) {
        const a = av.account;
        const trouble = readTrouble(lang, a, reading);
        const where = a.kind === 'manual' ? t(lang, 'acct.manual') : `${chainName(lang, a)} · ${addressShown(a)}`;
        return {
            id: `acct-${a.id}`, title: a.label,
            subtitle: trouble ? `${where} · ${trouble}` : where,
            meta: av.value ? inCur(lang, av.value, cur) : '—',
            ...(trouble && !reading ? { tone: 'warn' } : {}),
            link: { view: 'account', params: { id: a.id } },
        };
    }
    function accountTrouble(lang, v, reading) {
        const lines = [];
        for (const av of v.accounts) {
            const why = readTrouble(lang, av.account, reading.includes(av.account.id));
            if (why)
                lines.push(`${av.account.label}: ${why}`);
        }
        for (const o of v.overlaps.slice(0, OVERLAPS_NAMED)) {
            lines.push(t(lang, 'notice.overlap', { symbol: o.symbol, manual: o.manual.join(', '), wallets: o.wallets.join(', ') }));
        }
        if (v.overlaps.length > OVERLAPS_NAMED)
            lines.push(plural(lang, 'row.more', v.overlaps.length - OVERLAPS_NAMED));
        return lines;
    }
    const placer = (pts) => {
        const first = pts[0].at;
        const span = pts[pts.length - 1].at - first;
        return (ms) => (pts.length === 1 || !(span > 0) ? 0.5 : Math.min(1, Math.max(0, (ms - first) / span)));
    };
    const isoOf = (ms) => new Date(ms).toISOString();
    function when(lang, iso) {
        const day = clock.dayOf(iso);
        const time = clock.timeOf(iso);
        const today = clock.today();
        if (day === today)
            return t(lang, 'chart.when.today', { time });
        if (day === dayBefore(today))
            return t(lang, 'chart.when.yesterday', { time });
        return t(lang, 'chart.when.day', { date: date(lang, day, today), time });
    }
    function legacyTick(rng, ms) {
        const iso = isoOf(ms);
        if (rng === '24h')
            return clock.timeOf(iso).slice(0, 2);
        const day = clock.dayOf(iso);
        return String(Number(rng === '1y' ? day.slice(5, 7) : day.slice(8, 10)));
    }
    async function legacyChart(lang, cur, asked) {
        const now = Date.parse(store.now());
        const snaps = await store.snapshots(new Date(now - SPAN_MS['1y'] - 86_400_000).toISOString()).catch(() => []);
        const mine = asked !== null && LEGACY_RANGES.includes(asked) ? asked : null;
        let rng = mine ?? defaultRange(snaps, cur, now);
        let pts = seriesFor(snaps, rng, cur, now);
        if (!pts.length) {
            const other = LEGACY_RANGES.find((r) => seriesFor(snaps, r, cur, now).length > 0);
            if (other) {
                rng = other;
                pts = seriesFor(snaps, rng, cur, now);
            }
        }
        if (!pts.length) {
            return { type: 'text', tone: 'muted', body: t(lang, deps.host === 'solo' ? 'chart.empty_solo' : 'chart.empty') };
        }
        const at = placer(pts);
        const [lo, hi] = plotRange(Math.min(...pts.map((p) => p.v)), Math.max(...pts.map((p) => p.v)));
        const since = basisSince(snaps);
        const caption = [t(lang, `chart.caption.${rng}`),
            ...(since ? [t(lang, 'chart.since', { stamp: stamp(lang, clock, since) })] : [])].join(' · ');
        const ticks = [];
        for (const i of sparseIndices(pts.length)) {
            const label = legacyTick(rng, pts[i].at);
            if (ticks.length && ticks[ticks.length - 1].label === label)
                continue;
            ticks.push({ at: at(pts[i].at), label });
        }
        return {
            type: 'chart',
            label: t(lang, 'chart.label', { cur: signOf(cur) }),
            caption,
            points: pts.map((p) => ({ x: at(p.at), y: unit(p.v, lo, hi),
                label: `${money(lang, p.v, cur)} · ${stamp(lang, clock, isoOf(p.at))}` })),
            ticks,
            choices: LEGACY_RANGES.map((r) => ({ label: t(lang, `chart.range.${r}`), selected: r === rng,
                link: { view: 'portfolio', params: { range: r, cur, from: cur } } })),
        };
    }
    async function heroBlock(lang, v, cur, asked) {
        const now = Date.parse(store.now());
        const snaps = v.accounts.length ? await store.snapshots(EPOCH).catch(() => []) : [];
        const big = v.total ? shown(lang, v.total, cur) : null;
        const drawn = big?.cur ?? cur;
        const rng = heroRange(snaps, asked, drawn, now);
        const offered = enabledRanges(snaps, now);
        const series = heroSeries(snaps, rng, drawn, now);
        if (!series.length && big === null)
            return null;
        const choices = RANGES.map((r) => ({
            label: t(lang, `chart.tab.${r}`), selected: r === rng,
            ...(r !== rng && !offered.has(r) ? { disabled: true } : {}),
            link: { view: 'portfolio', params: { range: r, cur, from: cur } },
        }));
        const link = { view: 'portfolio', params: { cur: nextCur(cur), from: cur, range: rng } };
        const others = v.total && big
            ? CURRENCIES.filter((c) => c !== big.cur).map((c) => maybeIn(lang, v.total, c)).filter((s) => s !== null)
            : [];
        const base = { type: 'chart', variant: 'hero', label: t(lang, 'chart.label', { cur: signOf(drawn) }), choices };
        const figure = { value: big?.text ?? '—', link, ...(others.length ? { caption: `≈ ${others.join(' · ')}` } : {}) };
        if (!series.length) {
            return {
                ...base,
                headline: figure,
                points: [{ x: 0.5, y: 0.5, label: big.text, sub: t(lang, 'chart.when.now') }],
                ...(v.accounts.length ? { caption: t(lang, deps.host === 'solo' ? 'chart.empty_solo' : 'chart.empty') } : {}),
            };
        }
        const at = placer(series);
        const [lo, hi] = plotRange(Math.min(...series.map((p) => p.v)), Math.max(...series.map((p) => p.v)));
        const points = series.map((p) => ({ x: at(p.at), y: unit(p.v, lo, hi), label: money(lang, p.v, drawn), sub: when(lang, isoOf(p.at)) }));
        const live = v.total ? legOf(v.total, drawn) : null;
        const basisNow = basisOf(await store.accounts());
        let headline = figure;
        if (live !== null && Number.isFinite(live) && latestBasis(snaps) === basisNow) {
            const from = series[0].v;
            const delta = live - from;
            const change = from > 0 ? (delta / from) * 100 : null;
            const tone = toneOf(change !== null ? dirOf(change) : delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat');
            headline = { ...figure, delta: moneyChange(lang, delta, drawn),
                ...(change !== null ? { pill: pct(lang, change, true) } : {}), ...(tone ? { tone } : {}) };
        }
        const since = basisSince(snaps);
        return { ...base, headline, points,
            ...(since ? { caption: t(lang, 'chart.since', { stamp: stamp(lang, clock, since) }) } : {}) };
    }
    const drawsHero = (params) => deps.host === 'solo' || (readUi(params[UI_PARAM]) ?? 0) >= HERO_UI;
    function appendAccountForm(lang, f, blocks) {
        blocks.push({
            type: 'form', id: 'add_account', submit_label: t(lang, 'button.add'), open_with: t(lang, 'open.add_account'),
            action: { id: 'add_account', params: {} }, fields: [field(f.label), field(f.address), field(f.chain, 'auto')],
        });
    }
    async function appendCredentials(params, lang, f, blocks, rules) {
        if (deps.explorer && params.secure_input === '1') {
            blocks.push({ type: 'section', title: 'Blockscout' });
            try {
                const configured = await deps.explorer.configured();
                blocks.push({ type: 'text', tone: 'muted', body: t(lang, configured ? 'bs.in_use' : 'bs.setup') });
                blocks.push({
                    type: 'form', id: 'set_blockscout_key', submit_label: t(lang, 'bs.verify'),
                    open_with: t(lang, configured ? 'open.key_change' : 'open.key_add'),
                    action: { id: 'set_blockscout_key', params: {} }, fields: [field(f.blockscout)],
                });
                if (configured) blocks.push({ type: 'action', label: t(lang, 'button.key_remove'), tone: 'danger',
                    confirm: t(lang, 'bs.confirm'), action: { id: 'remove_blockscout_key', params: {} } });
            } catch {
                blocks.push({ type: 'notice', tone: 'warn', text: t(lang, 'bs.storage') });
            }
        }
        if (!deps.publicPricesOnly) {
            blocks.push({ type: 'section', title: t(lang, 'section.prices') });
            if (rules.cgKey && !rules.cgKeyChecked && quotes.checkKey && mayRecheck(rules.cgKey)) {
                const k = rules.cgKey;
                void quotes.checkKey(k).then((v) => (v === 'ok' ? store.markKeyChecked(new Date().toISOString(), k) : undefined))
                    .catch(() => undefined);
            }
            const trouble = keyTrouble(rules.cgKey);
            blocks.push({ type: 'text', tone: 'muted', body: !rules.cgKey
                    ? t(lang, 'prices.keyless')
                    : t(lang, rules.cgKeyChecked ? 'prices.keyed' : 'prices.key_untried', { tail: keyTail(rules.cgKey) ?? '' }) });
            if (trouble) {
                blocks.push({ type: 'notice', tone: 'warn',
                    text: t(lang, trouble.problem === 'rejected' ? 'prices.key_rejected' : 'prices.key_limited', { stamp: stamp(lang, clock, trouble.at) }) });
            }
            blocks.push({
                type: 'form', id: 'set_price_key', submit_label: t(lang, 'button.save'),
                open_with: t(lang, rules.cgKey ? 'open.key_change' : 'open.key_add'),
                action: { id: 'set_price_key', params: {} },
                fields: [field(f.apiKey)],
            });
            if (rules.cgKey) {
                blocks.push({ type: 'action', label: t(lang, 'button.key_remove'), tone: 'danger',
                    confirm: t(lang, 'confirm.key_remove'), action: { id: 'remove_price_key', params: {} } });
            }
        }
    }
    // A settings visit must not start a wallet sync, change currency or append a snapshot.
    async function settings(lang, params) {
        const f = portfolioFields(lang);
        const blocks = [];
        const section = params.protected_section;
        if (section === 'credentials') {
            await appendCredentials(params, lang, f, blocks, await store.rules());
        } else if (section === 'accounts') {
            blocks.push({ type: 'section', title: t(lang, 'section.accounts'), blurb: t(lang, 'blurb.accounts') });
            appendAccountForm(lang, f, blocks);
            blocks.push({ type: 'list', rows: (await store.accounts()).map(account =>
                accountRow(lang, {account}, 'usd', false)),
                empty: { title: t(lang, 'empty.accounts.title'), body: t(lang, 'empty.accounts.body') } });
        } else if (section === 'plans') {
            blocks.push({ type: 'section', title: t(lang, 'section.plan') });
            blocks.push({ type: 'list', rows: (await store.list()).map(x =>
                ({ id: keyOf(x), title: titleOf(x), link: link(x) })) });
        } else throw Error('Unsupported settings section');
        return { ui: UI, tool: TOOL, view: 'portfolio', title: t(lang, 'view.portfolio'), blocks };
    }
    async function portfolio(params) {
        const lang = deps.lang();
        if (params.secure_input === '1' && params.protected_section) return settings(lang, params);
        const asked = readCur(params.cur);
        const from = readCur(params.from);
        let rules = await store.rules();
        if (asked !== null && asked !== rules.displayCur
            && (from === null || from === (rules.displayCur ?? 'usd'))) {
            rules = await store.setDisplayCur(asked);
        }
        const cur = asked ?? rules.displayCur ?? 'usd';
        const range = readRange(params.range);
        const hero = drawsHero(params);
        const pulled = flag(params[REFRESH_PARAM]);
        const started = Date.now();
        if (reader) {
            const openAge = deps.host === 'solo' ? 30 * 60_000 : 75 * 60_000;
            await within(reader.refreshStale(store, pulled ? 2 * 60_000 : openAge, pulled ? { retryMs: 0 } : {}), 2_500);
        }
        const out = reader ? reader.reading(store) : [];
        const v = await worth(pulled);
        void takeSnapshot(store, quotes, { startedAt: started, deadlineMs: PAGE_DEADLINE_MS, valuation: v }).catch(() => undefined);
        const f = portfolioFields(lang);
        const held = [...v.coins, ...v.stables];
        const any = held.length + v.watches.length > 0;
        const times = [
            v.asOf ? t(lang, 'blurb.prices', { stamp: stamp(lang, clock, v.asOf) }) : any ? t(lang, 'blurb.no_prices') : null,
            v.balancesAsOf ? t(lang, 'blurb.balances', { stamp: stamp(lang, clock, v.balancesAsOf) }) : null,
        ].filter((x) => x !== null);
        const blocks = [{
                type: 'section', title: t(lang, 'section.portfolio'), ...(times.length ? { blurb: times.join(' · ') } : {}),
            }];
        const accountLines = accountTrouble(lang, v, out);
        if (accountLines.length)
            blocks.push({ type: 'notice', tone: 'warn', text: accountLines.join('\n') });
        if (v.stale && v.asOf
            && ((pulled && !v.fresh) || Date.parse(store.now()) - Date.parse(v.asOf) > STALE_NOTICE_MS)) {
            blocks.push({ type: 'notice', tone: 'warn',
                text: t(lang, v.fresh ? 'notice.some_stale' : 'notice.stale', { stamp: stamp(lang, clock, v.asOf) }) });
        }
        const unpriced = held.filter((x) => x.unpriced !== null);
        if (v.total === null && !v.fresh && unpriced.some((x) => x.unpriced === 'no_quote')) {
            blocks.push({ type: 'notice', tone: 'warn', text: t(lang, 'notice.no_prices') });
        }
        else if (unpriced.length) {
            blocks.push({ type: 'notice', tone: 'warn',
                text: t(lang, 'notice.unpriced', { symbols: unpriced.map((x) => x.symbol).join(', ') }) });
        }
        if (v.total && !hero) {
            const big = shown(lang, v.total, cur);
            const others = CURRENCIES.filter((c) => c !== big.cur)
                .map((c) => maybeIn(lang, v.total, c))
                .filter((s) => s !== null);
            const trend = trendOf(lang, v.total.change24h, big.cur);
            const caption = others.length ? `≈ ${others.join(' · ')}` : '';
            blocks.push({ type: 'stat', items: [{
                        label: t(lang, 'stat.total'), value: big.text, accent: 'primary',
                        ...(caption ? { caption } : {}),
                        ...(trend ? { pill: trend.text, ...(toneOf(trend.dir) ? { tone: toneOf(trend.dir) } : {}) } : {}),
                        link: { view: 'portfolio', params: { cur: nextCur(cur), from: cur, ...(range ? { range } : {}) } },
                    }] });
            if (big.cur === 'btc')
                blocks.push({ type: 'text', body: t(lang, 'note.in_btc'), tone: 'muted' });
        }
        if (hero) {
            const top = v.total || v.accounts.length ? await heroBlock(lang, v, cur, range) : null;
            if (top)
                blocks.push(top);
            else if (v.accounts.length) {
                blocks.push({ type: 'text', tone: 'muted', body: t(lang, deps.host === 'solo' ? 'chart.empty_solo' : 'chart.empty') });
            }
            if (v.total && shown(lang, v.total, cur).cur === 'btc')
                blocks.push({ type: 'text', body: t(lang, 'note.in_btc'), tone: 'muted' });
        }
        else if (v.accounts.length) {
            blocks.push(await legacyChart(lang, cur, range));
        }
        const split = [...v.coins, ...v.stables]
            .filter((x) => x.sharePct !== null && x.sharePct > 0 && !(rules.hideSmall && isSmall(x)))
            .sort((a, b) => (b.sharePct ?? 0) - (a.sharePct ?? 0));
        const MIN_LEN = 0.004;
        const row = (label, sharePct) => ({
            label, value: Math.max(sharePct / 100, MIN_LEN),
            value_label: sharePct < 0.05 ? t(lang, 'pct.under') : pct(lang, sharePct),
            role: 'reading',
        });
        let byCoin = [];
        if (split.length > 1) {
            const SHOWN = 12;
            const gather = split.length > SHOWN + 1;
            const named = gather ? split.slice(0, SHOWN) : split;
            const rest = gather ? split.slice(SHOWN) : [];
            const restPct = rest.reduce((s, x) => s + (x.sharePct ?? 0), 0);
            const twice = new Set(named.map((x) => x.symbol).filter((sym, i, all) => all.indexOf(sym) !== i));
            const rows = named.map((x) => row(twice.has(x.symbol) && x.name ? x.name : x.symbol, x.sharePct ?? 0));
            if (restPct > 0) {
                const gathered = row(t(lang, 'row.others', { n: String(rest.length) }), restPct);
                const at = rows.findIndex((r) => r.value < gathered.value);
                rows.splice(at === -1 ? rows.length : at, 0, gathered);
            }
            byCoin = rows;
        }
        const groups = splitGroups([...v.coins, ...v.stables]);
        const byGroup = groups.filter((g) => g.sharePct > 0)
            .map((g) => row(t(lang, `split.${g.key}`), g.sharePct));
        const detail = params.split === 'coins';
        const cardRows = byGroup.length > 1 && !detail ? byGroup : byCoin;
        if (cardRows.length > 1) {
            blocks.push({
                type: 'progress', label: cardRows[0].label, title: t(lang, 'card.split'), rows: cardRows,
                value: cardRows[0].value, value_label: cardRows[0].value_label, limit: 1, scale_label: pct(lang, 100),
            });
            if (byGroup.length > 1 && byCoin.length > 1) {
                const keep = {};
                for (const k of ['range', 'cur'])
                    if (typeof params[k] === 'string')
                        keep[k] = params[k];
                blocks.push({ type: 'list', rows: [{
                            id: 'split-toggle', title: t(lang, detail ? 'split.less' : 'split.more'),
                            link: { view: 'portfolio', params: { ...keep, split: detail ? 'groups' : 'coins' } },
                        }] });
            }
        }
        const small = [...v.coins, ...v.stables].filter(isSmall);
        const shownCoins = rules.hideSmall ? v.coins.filter((x) => !isSmall(x)) : v.coins;
        const shownStables = rules.hideSmall ? v.stables.filter((x) => !isSmall(x)) : v.stables;
        blocks.push({ type: 'section', title: t(lang, 'section.coins') });
        blocks.push({
            type: 'list',
            rows: [...capped(lang, shownCoins, cur, (x) => coinRow(lang, x, cur)),
                ...v.watches.filter((x) => x.stable === null).slice(0, SHOWN).map((x) => watchRow(lang, x, cur)),
                ...smallToggle(lang, rules.hideSmall, small.map((x) => x.value.usd))],
            empty: { title: t(lang, 'empty.coins.title'), body: t(lang, 'empty.coins.body') },
        });
        const parked = v.watches.filter((x) => x.stable !== null);
        if (shownStables.length || parked.length) {
            blocks.push({
                type: 'section', title: t(lang, 'section.stables'),
                ...(v.stableUsd !== null && v.stablePct !== null
                    ? { blurb: t(lang, 'blurb.stables', { value: money(lang, v.stableUsd, 'usd'), pct: pct(lang, v.stablePct) }) }
                    : {}),
            });
            blocks.push({ type: 'list', rows: [...capped(lang, shownStables, cur, (x) => stableRow(lang, x, cur)),
                    ...parked.slice(0, SHOWN).map((x) => watchRow(lang, x, cur))] });
        }
        blocks.push({
            type: 'form', id: 'follow_coin', submit_label: t(lang, 'button.follow'), open_with: t(lang, 'open.follow'),
            action: { id: 'follow_coin', params: {} }, fields: [field(f.symbol)],
        });
        blocks.push({ type: 'section', title: t(lang, 'section.accounts'), blurb: t(lang, 'blurb.accounts') });
        blocks.push({
            type: 'list', rows: v.accounts.map((a) => accountRow(lang, a, cur, out.includes(a.account.id))),
            empty: { title: t(lang, 'empty.accounts.title'), body: t(lang, 'empty.accounts.body') },
        });
        appendAccountForm(lang, f, blocks);
        blocks.push({ type: 'section', title: t(lang, 'section.rules'), blurb: t(lang, 'blurb.rules') });
        blocks.push({ type: 'text', body: [
                rules.newsWaitMin === null ? t(lang, 'rules.wait_unset') : plural(lang, 'rules.wait', rules.newsWaitMin),
                rules.rules === null ? t(lang, 'rules.other_unset') : t(lang, 'rules.other', { rules: rules.rules }),
            ].join('\n') });
        blocks.push({
            type: 'form', id: 'set_rules', submit_label: t(lang, 'button.save'),
            open_with: t(lang, rules.newsWaitMin === null && rules.rules === null ? 'open.rules_write' : 'open.rules_edit'),
            action: { id: 'set_rules', params: { rev: rules.updatedAt ?? NO_REV } },
            fields: [field(f.waitRule, plain(lang, rules.newsWaitMin)), field(f.rules, rules.rules)],
        });
        await appendCredentials(params, lang, f, blocks, rules);
        blocks.push({ type: 'text', tone: 'muted', body: t(lang, 'note.footer') });
        return { ui: UI, tool: TOOL, view: 'portfolio', title: t(lang, 'view.portfolio'), blocks,
            reload_after_ms: out.length ? RELOAD_WHILE_READING_MS : RELOAD_OPEN_MS };
    }
    function stalePrice(x) {
        if (!x.saved || x.priceAt === null)
            return false;
        return Date.parse(store.now()) - Date.parse(x.priceAt) >= MEMO_MS;
    }
    function levelText(lang, x) {
        const p = x.plan;
        const level = `$ ${qty(lang, p.level ?? 0)}`;
        const head = t(lang, p.levelClose === '4h' ? 'plan.level.4h' : p.levelClose === '1d' ? 'plan.level.1d' : 'plan.level.bare', { level });
        if (x.price === null)
            return head;
        if (stalePrice(x) && x.priceAt)
            return `${head} ${t(lang, 'plan.level.stale', { stamp: stamp(lang, clock, x.priceAt) })}`;
        const price = money(lang, x.price.usd, 'usd');
        if (x.distancePct !== null && x.distancePct > 0) {
            return `${head} ${t(lang, 'plan.level.distance', { price, pct: pct(lang, x.distancePct) })}`;
        }
        return `${head} ${t(lang, 'plan.level.below', { price })}`;
    }
    function planLines(lang, x, all) {
        const p = x.plan;
        const answers = [
            ['thesis', p.thesis], ['wrong_if', p.wrongIf], ['level', p.level === null ? null : levelText(lang, x)],
            ['size_rule', p.sizeRule], ['reentry_rule', p.reentryRule],
        ];
        return answers.filter(([, a]) => all || a !== null)
            .map(([k, a]) => `${t(lang, `plan.label.${k}`)} — ${a ?? t(lang, p.skipped.includes(k) ? 'plan.skipped' : 'plan.unset')}`);
    }
    function planBlurb(lang, p, answered) {
        if (answered === 0)
            return t(lang, 'plan.unwritten');
        const count = plural(lang, 'plan.answered', answered);
        if (p.at === null || p.via === null)
            return count;
        const day = date(lang, clock.dayOf(p.at), clock.today());
        return `${count} · ${t(lang, p.via === 'chat' ? 'plan.via_chat' : 'plan.via_app', { date: day })}`;
    }
    function stepBlocks(lang, x, rules, step) {
        const f = portfolioFields(lang);
        const waitPending = rules.newsWaitMin === null && !x.plan.skipped.includes(WAIT_STEP);
        const total = PLAN_STEPS.length + (waitPending ? 1 : 0);
        const n = step === WAIT_STEP ? PLAN_STEPS.length + 1 : PLAN_STEPS.indexOf(step) + 1;
        const fields = step === WAIT_STEP ? [field(f.waitStep)]
            : step === 'level' ? [field(f.levelStep), field(f.levelClose, '1d')]
                : [field(f[STEP_FIELD[step]])];
        return [
            { type: 'section', title: t(lang, 'section.next_step'), blurb: t(lang, 'plan.step', { n, total }) },
            { type: 'form', id: 'plan_step', submit_label: t(lang, 'button.save_continue'),
                action: { id: 'plan_step', params: { symbol: x.symbol, coin: keyOf(x), step } }, fields },
        ];
    }
    async function coinFor(params) {
        const coin = typeof params.coin === 'string' && params.coin ? params.coin : undefined;
        const ref = { coin, symbol: sym(params.symbol) ?? undefined };
        if (!ref.coin && !ref.symbol)
            return null;
        const found = await store.find(ref).catch(() => []);
        return found.length === 1 ? found[0] : null;
    }
    async function coin(params) {
        const lang = deps.lang();
        const h = await coinFor(params);
        if (h === null)
            return gone(lang);
        const pulled = flag(params[REFRESH_PARAM]);
        const ask = deps.market && h.coinId !== null && stableOf(h.coinId) === null && marketSymbol(h.symbol)
            ? deps.market.ask(h.symbol, { force: pulled, floorMs: FORCE_FLOOR_MS }) : null;
        const v = await worth(pulled);
        const rules = await store.rules();
        const cur = readCur(params.cur) ?? rules.displayCur ?? 'usd';
        const all = [...v.coins, ...v.stables, ...v.watches];
        const x = all.find((c) => keyOf(c) === keyOf(h) && c.symbol === h.symbol) ?? all.find((c) => keyOf(c) === keyOf(h));
        if (!x)
            return gone(lang);
        const f = portfolioFields(lang);
        const symbol = x.symbol;
        const coinKey = keyOf(x);
        const held = x.quantity > 0 ? `${qty(lang, x.quantity)} ${symbol}` : t(lang, 'row.none_held');
        const blocks = [{ type: 'section', title: titleOf(x), blurb: x.note ? `${held} · ${x.note}` : held }];
        if (pulled && !v.fresh && x.saved && x.priceAt) {
            blocks.push({ type: 'notice', tone: 'warn',
                text: t(lang, 'notice.stale', { stamp: stamp(lang, clock, x.priceAt) }) });
        }
        if (x.stable === null) {
            blocks.push({ type: 'section', title: t(lang, 'section.plan'), blurb: planBlurb(lang, x.plan, x.answered) });
            if (x.answered === 0) {
                blocks.push({ type: 'text', body: t(lang, 'plan.intro') });
            }
            else {
                const wait = rules.newsWaitMin === null ? t(lang, 'plan.unset') : plural(lang, 'plan.wait', rules.newsWaitMin);
                blocks.push({ type: 'text', body: [...planLines(lang, x, true), `${t(lang, 'plan.label.wait')} — ${wait}`].join('\n') });
                blocks.push({ type: 'text', tone: 'muted', body: t(lang, 'plan.fear_check') });
            }
            const step = nextStep(x.plan, rules);
            if (step !== null)
                blocks.push(...stepBlocks(lang, x, rules, step));
            if (x.answered > 0 || step === null || step === WAIT_STEP) {
                const p = x.plan;
                blocks.push({
                    type: 'form', id: 'set_plan', submit_label: t(lang, 'button.save'), open_with: t(lang, 'open.plan_edit'),
                    action: { id: 'set_plan', params: { symbol, coin: coinKey, rev: p.at ?? NO_REV } },
                    fields: [
                        field(f.thesis, p.thesis), field(f.wrongIf, p.wrongIf), field(f.level, plain(lang, p.level)),
                        field(f.levelClose, p.levelClose ?? '1d'), field(f.sizeRule, p.sizeRule), field(f.reentryRule, p.reentryRule),
                    ],
                });
            }
        }
        else {
            blocks.push({ type: 'text', body: t(lang, x.stable === 'eur' ? 'stable.eur' : 'stable.usd') });
            const lines = planLines(lang, x, false);
            if (lines.length)
                blocks.push({ type: 'text', body: lines.join('\n') });
            blocks.push({
                type: 'form', id: 'set_plan', submit_label: t(lang, 'button.save'), open_with: t(lang, 'open.plan_stable'),
                action: { id: 'set_plan', params: { symbol, coin: coinKey, form: 'stable', rev: x.plan.at ?? NO_REV } },
                fields: [field(f.thesis, x.plan.thesis), field(f.sizeRule, x.plan.sizeRule), field(f.reentryRule, x.plan.reentryRule)],
            });
        }
        if (x.unpriced !== null) {
            blocks.push({ type: 'notice', tone: 'warn', text: t(lang, `unpriced.${x.unpriced}`, { symbol }) });
        }
        else if (x.price !== null) {
            const value = x.value === null ? null : shown(lang, x.value, cur);
            const others = value === null ? []
                : CURRENCIES.filter((c) => c !== value.cur).map((c) => maybeIn(lang, x.value, c));
            const caption = [
                ...others.filter((s) => s !== null),
                ...(x.sharePct !== null ? [t(lang, 'caption.share', { pct: pct(lang, x.sharePct) })] : []),
            ];
            const price = shown(lang, x.price, cur);
            const old = stalePrice(x) && x.priceAt !== null;
            const trend = old ? null : trendOf(lang, x.price.change24h, price.cur);
            blocks.push({ type: 'stat', items: [
                    value === null
                        ? { label: t(lang, 'stat.value'), value: t(lang, 'stat.none_held') }
                        : { label: t(lang, 'stat.value'), value: value.text,
                            ...(caption.length ? { caption: caption.join(' · ') } : {}) },
                    { label: t(lang, 'stat.price'), value: price.text,
                        ...(old ? { caption: stamp(lang, clock, x.priceAt) } : {}),
                        ...(trend ? { pill: trend.text, ...(toneOf(trend.dir) ? { tone: toneOf(trend.dir) } : {}) } : {}) },
                ] });
        }
        if (x.coinId !== null && !KNOWN_IDS.has(x.coinId)) {
            blocks.push({ type: 'text', tone: 'muted',
                body: t(lang, 'coin.match', { name: x.name ?? symbol, id: x.coinId }) });
        }
        let marketPending = false;
        if (ask && x.stable === null && x.unpriced === null && x.price !== null) {
            const read = await ask.read();
            marketPending = read.spot.kind === 'pending';
            blocks.push(...marketBlocks(lang, clock, x.symbol, read, x.price.usd, stalePrice(x)));
        }
        if (x.inAccounts.length) {
            blocks.push({ type: 'section', title: t(lang, 'section.where') });
            blocks.push({ type: 'list', rows: x.inAccounts.map((w) => {
                    const part = x.price && x.coinId ? valueOf(x.coinId, w.amount, x.price) : null;
                    return { id: `acct-${w.accountId}`, title: w.label,
                        subtitle: `${qty(lang, w.amount)} ${symbol}`, meta: part ? inCur(lang, part, cur) : '—',
                        link: { view: 'account', params: { id: w.accountId } } };
                }) });
        }
        if (!x.virtual) {
            const confirm = t(lang, 'confirm.remove_plan', { symbol });
            blocks.push({ type: 'action', label: t(lang, 'button.remove_plan'), tone: 'danger', confirm,
                action: { id: 'remove_holding', params: { symbol, coin: coinKey }, confirm } });
        }
        return { ui: UI, tool: TOOL, view: 'coin', title: symbol, blocks,
            reload_after_ms: marketPending ? RELOAD_WHILE_READING_MS : RELOAD_OPEN_MS };
    }
    function goneAccount(lang) {
        return { ui: UI, tool: TOOL, view: 'account', title: t(lang, 'view.account'),
            blocks: [{ type: 'section', title: t(lang, 'view.account') },
                { type: 'notice', text: t(lang, 'gone.account'), tone: 'warn' }] };
    }
    async function account(params) {
        const lang = deps.lang();
        let a = await store.accountById(params.id);
        if (a === null)
            return goneAccount(lang);
        const pulled = flag(params[REFRESH_PARAM]);
        const nowMs = Date.parse(store.now());
        const stale = a.readAt === null || nowMs - Date.parse(a.readAt) > 30 * 60_000;
        const rested = a.triedAt === null || a.triedAt === a.readAt || nowMs - Date.parse(a.triedAt) > READ_RETRY_MS;
        if (reader && a.kind === 'wallet' && (pulled || (stale && rested))) {
            await within(reader.refresh(store, a.id), 2_500);
            a = (await store.accountById(a.id)) ?? a;
        }
        const v = await worth(pulled);
        const rules = await store.rules();
        const cur = readCur(params.cur) ?? rules.displayCur ?? 'usd';
        const f = portfolioFields(lang);
        const av = v.accounts.find((x) => x.account.id === a.id);
        const blocks = [{
                type: 'section', title: a.label,
                blurb: a.kind === 'manual' ? t(lang, 'acct.manual') : `${chainName(lang, a)} · ${addressShown(a)}`,
            }];
        const beingRead = reader ? reader.reading(store).includes(a.id) : false;
        const trouble = readTrouble(lang, a, beingRead);
        if (trouble)
            blocks.push({ type: 'notice', tone: 'warn', text: trouble });
        if (av?.value) {
            const big = shown(lang, av.value, cur);
            const others = CURRENCIES.filter((c) => c !== big.cur).map((c) => maybeIn(lang, av.value, c))
                .filter((s) => s !== null);
            blocks.push({ type: 'stat', items: [{ label: t(lang, 'stat.account'), value: big.text, accent: 'primary',
                        ...(others.length ? { caption: `≈ ${others.join(' · ')}` } : {}) }] });
        }
        blocks.push({
            type: 'form', id: 'rename_account', submit_label: t(lang, 'button.save'), open_with: t(lang, 'open.rename'),
            action: { id: 'rename_account', params: { id: a.id, rev: a.updatedAt } }, fields: [field(f.label, a.label)],
        });
        const lines = [];
        if (a.kind === 'wallet' && a.readAt)
            lines.push(t(lang, 'acct.read', { stamp: stamp(lang, clock, a.readAt) }));
        if (a.kind === 'manual')
            lines.push(t(lang, 'acct.set', { stamp: stamp(lang, clock, a.updatedAt) }));
        if (a.code === 'scan_capped')
            lines.push(t(lang, 'code.scan_capped'));
        if (a.unlisted)
            lines.push(plural(lang, 'acct.unlisted', a.unlisted));
        if (a.dropped)
            lines.push(plural(lang, 'acct.dropped', a.dropped));
        const unread = a.chains.filter((c) => a.coverage[c]?.code && a.coverage[c]?.ok).map((c) => CHAINS[c].name);
        const never = a.chains.filter((c) => a.coverage[c]?.code && !a.coverage[c]?.ok).map((c) => CHAINS[c].name);
        if (unread.length)
            lines.push(t(lang, 'acct.chains_unread', { chains: unread.join(', ') }));
        if (never.length)
            lines.push(t(lang, 'acct.chains_never', { chains: never.join(', ') }));
        if (a.chains.length > 1)
            lines.push(t(lang, 'acct.not_read.evm'));
        else if (a.chain)
            lines.push(t(lang, `acct.not_read.${a.chain === 'btc' && a.address && /^[xyz]pub/.test(a.address) ? 'xpub' : a.chain}`));
        if (lines.length)
            blocks.push({ type: 'text', tone: 'muted', body: lines.join('\n') });
        const mineBal = a.kind === 'wallet' && a.chains.length > 1
            ? (await store.balances()).filter((b) => b.accountId === a.id) : [];
        const priceOf = new Map([...v.coins, ...v.stables].filter((x) => x.price && x.coinId).map((x) => [x.coinId, x.price]));
        const chainsOf = (coinId) => {
            const b = mineBal.find((x) => x.coinId === coinId);
            return b?.byChain ? Object.entries(b.byChain).filter(([, n]) => Number(n) > 0).map(([c]) => c) : [];
        };
        if (mineBal.length || (a.kind === 'wallet' && a.chains.length > 1)) {
            const worthOn = new Map();
            for (const b of mineBal) {
                const price = priceOf.get(b.coinId);
                if (!price)
                    continue;
                for (const [c, n] of Object.entries(b.byChain ?? { [a.chain ?? '']: b.amount })) {
                    const part = valueOf(b.coinId, Number(n), price);
                    const had = worthOn.get(c) ?? { usd: 0, eur: 0, btc: 0 };
                    worthOn.set(c, { usd: had.usd + part.usd, eur: had.eur === null || part.eur === null ? null : had.eur + part.eur,
                        btc: had.btc === null || part.btc === null ? null : had.btc + part.btc });
                }
            }
            const usdOn = (c) => worthOn.get(c)?.usd ?? 0;
            const rows = [...a.chains].sort((p, q) => usdOn(q) - usdOn(p)).map((c) => {
                const st = c === a.chain ? null : a.coverage[c];
                const state = c !== a.chain && !st ? 'never' : st?.code ? 'unread' : st?.doubt ? 'doubt' : null;
                const w = worthOn.get(c);
                return { id: `chain-${c}`, title: CHAINS[c].name, meta: w && w.usd > 0 ? inCur(lang, w, cur) : '—',
                    ...(state ? { subtitle: t(lang, `chain.state.${state}`) } : {}),
                    ...(w && w.usd > 0 ? {} : { tone: 'muted' }) };
            });
            blocks.push({ type: 'section', title: t(lang, 'section.by_chain') }, { type: 'list', rows });
        }
        const hideSmall = rules.hideSmall;
        const here = [...v.coins, ...v.stables].filter((x) => x.inAccounts.some((w) => w.accountId === a.id))
            .map((x) => {
            const amount = x.inAccounts.find((w) => w.accountId === a.id).amount;
            return { x, amount, part: x.price && x.coinId ? valueOf(x.coinId, amount, x.price) : null };
        })
            .sort((p, q) => (q.part?.usd ?? -1) - (p.part?.usd ?? -1));
        const small = (p) => isSmall({ value: p.part, answered: p.x.answered });
        const tiny = here.filter(small);
        const listed = hideSmall ? here.filter((p) => !small(p)) : here;
        const rest = listed.slice(SHOWN);
        blocks.push({ type: 'section', title: t(lang, 'section.coins') });
        blocks.push({
            type: 'list',
            rows: [
                ...listed.slice(0, SHOWN).map(({ x, amount, part }) => ({
                    id: keyOf(x), title: titleOf(x),
                    subtitle: [qty(lang, amount), ...(() => {
                            const on = x.coinId ? chainsOf(x.coinId) : [];
                            return on.length && !(on.length === 1 && on[0] === a.chain)
                                ? [t(lang, 'acct.on_chains', { chains: on.map((c) => CHAINS[c]?.name ?? c).join(', ') })] : [];
                        })()].join(' · '),
                    meta: part ? inCur(lang, part, cur) : '—',
                    ...(part ? {} : { tone: 'muted' }), link: link(x),
                })),
                ...(rest.length ? [{ id: `more-${SHOWN}`, title: plural(lang, 'row.more', rest.length),
                        meta: money(lang, rest.reduce((sum, p) => sum + (p.part?.usd ?? 0), 0), 'usd'),
                        tone: 'muted' }] : []),
                ...smallToggle(lang, hideSmall, tiny.map((p) => p.part.usd)),
            ],
            empty: { title: t(lang, a.kind === 'manual' ? 'empty.manual.title' : 'empty.wallet.title'),
                body: t(lang, a.kind === 'manual' ? 'empty.manual.body' : 'empty.wallet.body') },
        });
        if (a.kind === 'manual') {
            blocks.push({
                type: 'form', id: 'set_account_coin', submit_label: t(lang, 'button.save'), open_with: t(lang, 'open.account_coin'),
                action: { id: 'set_account_coin', params: { id: a.id } }, fields: [field(f.symbol), field(f.amount)],
            });
        }
        else if (reader) {
            blocks.push({ type: 'action', label: t(lang, 'button.refresh'), action: { id: 'refresh_account', params: { id: a.id } } });
        }
        const confirm = t(lang, 'confirm.remove_account', { label: a.label });
        blocks.push({ type: 'action', label: t(lang, 'button.remove_account'), tone: 'danger', confirm,
            action: { id: 'remove_account', params: { id: a.id }, confirm } });
        return { ui: UI, tool: TOOL, view: 'account', title: a.label, blocks,
            reload_after_ms: beingRead ? RELOAD_WHILE_READING_MS : RELOAD_OPEN_MS };
    }
    function done(message) {
        return { ok: true, message, reload: true, prefill: null, field_errors: {} };
    }
    function ok(lang, key, vars = {}) {
        return done(t(lang, key, vars));
    }
    function no(lang, key, vars = {}, reload = false) {
        return { ok: false, message: t(lang, key, vars), reload, prefill: null, field_errors: {} };
    }
    const notFound = (lang) => no(lang, 'err.not_found', {}, true);
    function refused(lang, e) {
        if (e.code === 'not_found')
            return notFound(lang);
        const key = `err.${e.code}`;
        const said = t(lang, key, e.max !== undefined ? { max: e.max } : {});
        const message = said === key ? e.message : said;
        return { ok: false, message, reload: false, prefill: null, field_errors: e.field ? { [e.field]: message } : {} };
    }
    function saved(lang, h, r) {
        const vars = { symbol: h.symbol, name: h.name ?? h.coinId ?? '' };
        if (h.coinId === null)
            return t(lang, r?.failed ? 'msg.saved_unchecked' : 'msg.saved_unknown', vars);
        if (r?.candidates)
            return t(lang, 'msg.saved_candidates', vars);
        return t(lang, h.name ? 'msg.saved_named' : 'msg.saved', vars);
    }
    const accountFor = (params) => store.accountById(params.id);
    async function followCoin(lang, input) {
        const symbol = checkSymbol(input.symbol);
        const known = await store.find({ symbol });
        if (known.length)
            return ok(lang, 'msg.already_listed', { symbol });
        const r = await quotes.resolve(symbol, { deadlineMs: RESOLVE_DEADLINE_MS, key: usableKey(await store.rules()) });
        const h = await store.ensureRow({ coinId: r.coinId, symbol, name: r.name });
        return done(saved(lang, h, r));
    }
    async function addAccount(lang, input) {
        const chain = blank(input.chain) || input.chain === 'auto' ? undefined : input.chain;
        const a = await store.addAccount({ label: input.label, address: blank(input.address) ? undefined : input.address, chain });
        if (a.kind === 'wallet' && reader)
            void reader.refresh(store, a.id).catch(() => undefined);
        return ok(lang, a.kind === 'wallet' ? 'msg.wallet_added' : 'msg.account_added', { label: a.label });
    }
    async function setAccountCoin(lang, params, input) {
        const a = await accountFor(params);
        if (a === null)
            return no(lang, 'gone.account', {}, true);
        const amount = checkAmount(input.amount);
        const c = await coinForManual(store, quotes, input.symbol, undefined, a.id);
        if (params.rev !== undefined) {
            const current = await accountFor(params);
            if (!current || current.label !== a.label || stale(params, current.updatedAt))
                return no(lang, 'err.stale_account');
        }
        await store.setManualCoin(a.label, { coinId: c.coinId, symbol: c.symbol, name: c.name, amount }, params.review);
        return ok(lang, amount > 0 ? (c.coinId.startsWith('sym:') ? 'msg.coin_set_unknown' : 'msg.coin_set') : 'msg.coin_unset', { symbol: c.symbol, label: a.label });
    }
    async function planRow(params) {
        const h = await coinFor(params);
        if (h === null)
            return null;
        return h.virtual ? store.ensureRow({ coinId: h.coinId, symbol: h.symbol, name: h.name }) : h;
    }
    async function planStep(lang, params, input) {
        const step = stepOf(params.step);
        if (step === null)
            throw new PortfolioError('bad_field', 'not a step of the plan', 'field');
        const row = await planRow(params);
        if (row === null)
            return notFound(lang);
        const symbol = row.symbol;
        const skip = async () => { await store.skipStep(symbol, step); return ok(lang, 'msg.step_skipped'); };
        if (step === WAIT_STEP) {
            if (blank(input.news_wait_min))
                return skip();
            if ((await store.get(symbol)) === null)
                return notFound(lang);
            await store.setRules({ newsWaitMin: input.news_wait_min });
            return ok(lang, 'msg.rules_saved');
        }
        if (step === 'level') {
            if (blank(input.level) || checkLevel(input.level) === null)
                return skip();
            await store.setPlan(symbol, { level: input.level, levelClose: blank(input.level_close) ? '1d' : input.level_close }, { via: 'app' });
            return ok(lang, 'msg.plan_saved');
        }
        const answer = input[step];
        if (blank(answer))
            return skip();
        await store.setPlan(symbol, { [PLAN_KEY[step]]: answer }, { via: 'app' });
        return ok(lang, 'msg.plan_saved');
    }
    async function setPlan(lang, params, input) {
        const before = await planRow(params);
        if (before === null)
            return notFound(lang);
        const symbol = before.symbol;
        if (stale(params, before.plan.at))
            return no(lang, 'err.stale_coin');
        if (params.form === 'stable') {
            const patch = { thesis: input.thesis ?? '', sizeRule: input.size_rule ?? '', reentryRule: input.reentry_rule ?? '' };
            await store.setPlan(symbol, patch, { via: 'app' });
        }
        else {
            await store.setPlan(symbol, {
                thesis: input.thesis, wrongIf: input.wrong_if, level: input.level, levelClose: input.level_close,
                sizeRule: input.size_rule, reentryRule: input.reentry_rule,
            }, { replace: true, via: 'app' });
        }
        return ok(lang, 'msg.plan_saved');
    }
    async function act(action, input, params) {
        const lang = deps.lang();
        const inp = input ?? {};
        const par = params ?? {};
        if (deps.publicPricesOnly && action.endsWith('_price_key'))
            return no(lang, 'err.old_form', {}, true);
        try {
            switch (action) {
                case 'add_holding':
                case 'set_quantity':
                    return no(lang, 'err.old_form', {}, true);
                case 'remove_holding': {
                    const h = await coinFor(par);
                    if (h === null || h.virtual || !(await store.remove(h.symbol)))
                        return notFound(lang);
                    return ok(lang, 'msg.plan_removed', { symbol: h.symbol });
                }
                case 'follow_coin':
                    return await followCoin(lang, inp);
                case 'set_small': {
                    const hide = String(par.hide ?? '1') !== '0';
                    await store.setHideSmall(hide);
                    return ok(lang, hide ? 'msg.small_hidden' : 'msg.small_shown');
                }
                case 'add_account':
                    return await addAccount(lang, inp);
                case 'set_account_coin':
                    return await setAccountCoin(lang, par, inp);
                case 'rename_account': {
                    const a = await accountFor(par);
                    if (a === null)
                        return no(lang, 'gone.account', {}, true);
                    if (stale(par, a.updatedAt))
                        return no(lang, 'err.stale_account');
                    const r = await store.renameAccount(a.label, inp.label);
                    return ok(lang, 'msg.account_renamed', { label: r.label });
                }
                case 'remove_account': {
                    const a = await accountFor(par);
                    if (a === null)
                        return no(lang, 'gone.account', {}, true);
                    await store.removeAccount(a.label);
                    return ok(lang, 'msg.account_removed', { label: a.label });
                }
                case 'refresh_account': {
                    const a = await accountFor(par);
                    if (a === null)
                        return no(lang, 'gone.account', {}, true);
                    if (reader && a.kind === 'wallet')
                        void reader.refresh(store, a.id).catch(() => undefined);
                    return ok(lang, 'msg.reading', { label: a.label });
                }
                case 'plan_step':
                    return await planStep(lang, par, inp);
                case 'set_plan':
                    return await setPlan(lang, par, inp);
                case 'set_blockscout_key':
                case 'remove_blockscout_key': {
                    if (!deps.explorer) return no(lang, 'err.old_form', {}, true);
                    try {
                        if (action === 'remove_blockscout_key') {
                            await deps.explorer.remove();
                            return ok(lang, 'bs.removed');
                        }
                        const result = await deps.explorer.save(inp.api_key);
                        return result === 'saved' ? ok(lang, 'bs.saved') : no(lang, 'bs.' + result);
                    } catch { return no(lang, 'bs.storage'); }
                }
                case 'set_price_key': {
                    const key = checkApiKey(inp.key);
                    const verdict = quotes.checkKey ? await quotes.checkKey(key) : 'unknown';
                    if (verdict === 'rejected') {
                        throw new PortfolioError('key_rejected', 'CoinGecko does not accept that key', 'key');
                    }
                    await store.setApiKey(key, verdict === 'ok' ? new Date().toISOString() : null);
                    return ok(lang, verdict === 'ok' ? 'msg.key_saved' : 'msg.key_saved_untried');
                }
                case 'remove_price_key':
                    await store.setApiKey(null);
                    return ok(lang, 'msg.key_removed');
                case 'set_rules': {
                    if (stale(par, (await store.rules()).updatedAt))
                        return no(lang, 'err.stale_rules');
                    await store.setRules({ newsWaitMin: inp.news_wait_min, rules: inp.rules }, { replace: true });
                    return ok(lang, 'msg.rules_saved');
                }
                default:
                    return no(lang, 'err.unknown_action');
            }
        }
        catch (e) {
            if (e instanceof PortfolioError)
                return refused(lang, e);
            if (e instanceof TypeError || e instanceof RangeError)
                return no(lang, 'err.bad_value');
            throw e;
        }
    }
    return {
        tool: TOOL,
        summary() {
            const lang = deps.lang();
            return {
                label: t(lang, 'surface.label'),
                icon: PORTFOLIO_ICON,
                blurb: t(lang, 'surface.blurb'),
                views: [{ id: 'portfolio', label: t(lang, 'view.portfolio'), default: true }],
            };
        },
        async view(view, params) {
            const p = params ?? {};
            if (view === 'coin')
                return coin(p);
            if (view === 'account')
                return account(p);
            return portfolio(p);
        },
        act,
    };
}
