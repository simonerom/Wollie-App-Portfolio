import { STABLE_IDS } from './known.js';
import { SOURCE } from './quotes.js';
const QUOTE_CHUNK = 100;
export function answeredOf(plan) {
    return [plan.thesis, plan.wrongIf, plan.level, plan.sizeRule, plan.reentryRule].filter((v) => v !== null).length;
}
export function stableOf(coinId) {
    return coinId !== null && Object.prototype.hasOwnProperty.call(STABLE_IDS, coinId) ? STABLE_IDS[coinId] : null;
}
export function priceOf(coinId, q, btc) {
    if (q === null || q.usd === null)
        return null;
    const usd = q.usd;
    const eur = q.eur ?? (btc?.usd && btc.eur !== null ? (usd * btc.eur) / btc.usd : null);
    const inBtc = coinId === 'bitcoin' ? 1 : btc?.usd ? usd / btc.usd : q.btc;
    const change24h = {
        usd: q.usd24h, eur: q.eur24h, btc: coinId === 'bitcoin' ? 0 : q.btc24h,
    };
    return { usd, eur, btc: inBtc, change24h };
}
export function valueOf(coinId, quantity, price) {
    return {
        usd: quantity * price.usd,
        eur: price.eur === null ? null : quantity * price.eur,
        btc: coinId === 'bitcoin' ? quantity : price.btc === null ? null : quantity * price.btc,
    };
}
export function distanceOf(level, price) {
    if (level === null || price === null || !(price.usd > 0))
        return null;
    return ((price.usd - level) / price.usd) * 100;
}
export function change24hIn(rows, cur) {
    let now = 0;
    let then = 0;
    let whole = true;
    for (const r of rows) {
        const c = r.price?.change24h?.[cur];
        const v = r.value === null ? null : r.value[cur];
        if (v === null || v === undefined || c === null || c === undefined || !(1 + c / 100 > 0)) {
            whole = false;
            continue;
        }
        now += v;
        then += v / (1 + c / 100);
    }
    return whole && then > 0 ? ((now - then) / then) * 100 : null;
}
export function change24hOf(rows) {
    return { usd: change24hIn(rows, 'usd'), eur: change24hIn(rows, 'eur'), btc: change24hIn(rows, 'btc') };
}
const byValue = (a, b) => (a.value === null ? 1 : 0) - (b.value === null ? 1 : 0)
    || (b.value?.usd ?? 0) - (a.value?.usd ?? 0)
    || a.symbol.localeCompare(b.symbol);
export async function valuate(store, quotes, opts) {
    const holdings = await store.list();
    const ids = [...new Set(holdings.map((h) => h.coinId).filter((id) => id !== null))];
    const used = new Map();
    let fresh = false;
    if (ids.length) {
        const fallBack = async (want) => {
            const saved = await store.lastQuotes(want).catch(() => ({}));
            for (const [id, q] of Object.entries(saved))
                used.set(id, { quote: q, at: q.fetchedAt, saved: true });
        };
        try {
            for (let i = 0; i < ids.length; i += QUOTE_CHUNK) {
                const got = await quotes.get(ids.slice(i, i + QUOTE_CHUNK), opts.deadlineMs, { force: opts.force === true, key: opts.key ?? null });
                fresh = true;
                for (const [id, quote] of Object.entries(got.quotes))
                    used.set(id, { quote, at: got.fetchedAt, saved: false });
                await store.saveQuotes(got.quotes, got.fetchedAt).catch(() => undefined);
            }
            const missing = [...ids, 'bitcoin'].filter((id) => !used.has(id));
            if (missing.length)
                await fallBack(missing);
        }
        catch {
            await fallBack([...ids, 'bitcoin']);
        }
    }
    const btc = used.get('bitcoin')?.quote ?? null;
    const touched = new Set();
    const quoteFor = (h) => {
        const u = h.coinId === null ? undefined : used.get(h.coinId);
        if (u === undefined)
            return null;
        if (u.saved && h.coinId !== 'bitcoin' && Date.parse(u.at) < Date.parse(h.createdAt))
            return null;
        return u;
    };
    const valued = holdings.map((h) => {
        const answered = answeredOf(h.plan);
        const stable = stableOf(h.coinId);
        const base = { ...h, stable, answered, price: null, value: null, sharePct: null, distancePct: null,
            priceAt: null, saved: false };
        if (h.coinId === null)
            return { ...base, unpriced: 'unknown' };
        const u = quoteFor(h);
        const price = priceOf(h.coinId, u?.quote ?? null, btc);
        if (price === null || u === null)
            return { ...base, unpriced: fresh ? 'no_price' : 'no_quote' };
        touched.add(h.coinId);
        if (btc !== null && h.coinId !== 'bitcoin')
            touched.add('bitcoin');
        return {
            ...base, unpriced: null, price, priceAt: u.at, saved: u.saved,
            value: h.quantity > 0 ? valueOf(h.coinId, h.quantity, price) : null,
            distancePct: distanceOf(h.plan.level, price),
        };
    });
    const held = valued.filter((v) => v.quantity > 0);
    const priced = held.filter((v) => v.value !== null);
    let total = null;
    if (priced.length) {
        const usd = priced.reduce((s, v) => s + v.value.usd, 0);
        const eurs = priced.map((v) => v.value.eur);
        const eur = eurs.every((e) => e !== null) ? eurs.reduce((s, e) => s + e, 0)
            : btc?.usd && btc.eur !== null ? (usd * btc.eur) / btc.usd : null;
        const btcs = priced.map((v) => v.value.btc);
        const inBtc = btc?.usd ? usd / btc.usd : btcs.every((b) => b !== null) ? btcs.reduce((s, b) => s + b, 0) : null;
        total = { usd, eur, btc: inBtc, change24h: change24hOf(priced) };
        for (const v of priced)
            v.sharePct = usd > 0 ? (v.value.usd / usd) * 100 : null;
    }
    const stables = held.filter((v) => v.stable !== null).sort(byValue);
    const pricedStables = stables.filter((v) => v.value !== null);
    const stableUsd = pricedStables.length ? pricedStables.reduce((s, v) => s + v.value.usd, 0) : null;
    const ats = [...touched].map((id) => used.get(id)).filter(Boolean);
    const oldest = ats.reduce((o, u) => (o === null || Date.parse(u.at) < Date.parse(o) ? u.at : o), null);
    const accounts = store.accounts ? await store.accounts().catch(() => []) : [];
    const perAccount = accounts.map((account) => {
        let usd = 0;
        let eur = 0;
        let inBtc = 0;
        let priced = 0;
        let unpricedN = 0;
        let coins = 0;
        for (const v of valued) {
            const here = v.inAccounts.find((w) => w.accountId === account.id);
            if (!here)
                continue;
            coins += 1;
            if (v.price === null || v.coinId === null) {
                unpricedN += 1;
                continue;
            }
            const part = valueOf(v.coinId, here.amount, v.price);
            priced += 1;
            usd += part.usd;
            eur = eur === null || part.eur === null ? null : eur + part.eur;
            inBtc = inBtc === null || part.btc === null ? null : inBtc + part.btc;
        }
        return { account, value: priced ? { usd, eur, btc: inBtc } : null, unpriced: unpricedN, coins };
    });
    const overlaps = valued.filter((v) => v.inAccounts.some((w) => w.kind === 'manual')
        && v.inAccounts.some((w) => w.kind === 'wallet'))
        .map((v) => ({ coinId: v.coinId ?? `sym:${v.symbol}`, symbol: v.symbol,
        manual: v.inAccounts.filter((w) => w.kind === 'manual').map((w) => w.label),
        wallets: v.inAccounts.filter((w) => w.kind === 'wallet').map((w) => w.label) }));
    const wallets = accounts.filter((a) => a.kind === 'wallet');
    const balancesAsOf = wallets.length && wallets.every((a) => a.readAt !== null)
        ? wallets.reduce((o, a) => (o === null || a.readAt < o ? a.readAt : o), null) : null;
    return {
        accounts: perAccount,
        overlaps,
        balancesAsOf,
        coins: held.filter((v) => v.stable === null).sort(byValue),
        stables,
        watches: valued.filter((v) => v.quantity <= 0).sort((a, b) => a.symbol.localeCompare(b.symbol)),
        total,
        stableUsd,
        stablePct: stableUsd !== null && total !== null && total.usd > 0 ? (stableUsd / total.usd) * 100 : null,
        asOf: oldest,
        stale: ats.some((u) => u.saved),
        fresh,
        source: SOURCE,
    };
}
