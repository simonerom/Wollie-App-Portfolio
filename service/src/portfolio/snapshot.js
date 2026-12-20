import { usableKey } from './store.js';
import { valuate, valueOf } from './valuation.js';
const FRESH_READ_MS = 2 * 3_600_000;
const FRESH_PRICE_MS = 15 * 60_000;
export function hourOf(ms) {
    const d = new Date(ms);
    d.setUTCMinutes(0, 0, 0);
    return d.toISOString().replace(/\.\d{3}Z$/, 'Z');
}
export function incompleteBecause(v, now) {
    if (v.total === null)
        return 'no total';
    for (const a of v.accounts) {
        if (a.account.kind !== 'wallet')
            continue;
        if (a.account.readAt === null || now - Date.parse(a.account.readAt) > FRESH_READ_MS) {
            return `wallet ${a.account.label} not read recently`;
        }
    }
    const held = [...v.coins, ...v.stables];
    if (held.some((x) => x.unpriced === 'no_quote'))
        return 'a price did not arrive';
    if (!v.fresh && held.some((x) => x.saved && x.priceAt !== null && now - Date.parse(x.priceAt) > FRESH_PRICE_MS)) {
        return 'prices are old';
    }
    return null;
}
export function basisOf(accounts) {
    const parts = [];
    for (const a of accounts) {
        parts.push([a.id, `${a.id}`]);
        for (const c of a.chains.slice(1))
            if (a.coverage[c]?.ok)
                parts.push([a.id, `${a.id}.${c}`]);
    }
    return parts.sort((x, y) => x[0] - y[0] || (x[1] < y[1] ? -1 : x[1] > y[1] ? 1 : 0)).map((p) => p[1]).join(',');
}
export function partsOf(v, accounts, balances, basis) {
    const out = {};
    for (const p of basis.split(',').filter(Boolean))
        out[p] = [0, 0, 0];
    const byId = new Map(accounts.map((a) => [a.id, a]));
    const eurPerUsd = v.total && v.total.usd > 0 && v.total.eur !== null ? v.total.eur / v.total.usd : null;
    const btcPerUsd = v.total && v.total.usd > 0 && v.total.btc !== null ? v.total.btc / v.total.usd : null;
    const priced = new Map([...v.coins, ...v.stables].filter((x) => x.price !== null && x.coinId !== null)
        .map((x) => [x.coinId, x.price]));
    const add = (part, coinId, amount) => {
        const price = priced.get(coinId);
        const slot = out[part];
        if (!price || !slot || !(amount > 0))
            return;
        const val = valueOf(coinId, amount, price);
        slot[0] += val.usd;
        const eur = val.eur ?? (eurPerUsd === null ? null : val.usd * eurPerUsd);
        const btc = val.btc ?? (btcPerUsd === null ? null : val.usd * btcPerUsd);
        slot[1] = slot[1] === null || eur === null ? null : slot[1] + eur;
        slot[2] = slot[2] === null || btc === null ? null : slot[2] + btc;
    };
    for (const b of balances) {
        const a = byId.get(b.accountId);
        if (!a)
            continue;
        if (a.kind === 'wallet' && b.byChain) {
            for (const [c, amount] of Object.entries(b.byChain)) {
                add(c === a.chain ? `${a.id}` : `${a.id}.${c}`, b.coinId, Number(amount));
            }
        }
        else {
            add(`${a.id}`, b.coinId, b.amount);
        }
    }
    return out;
}
export async function takeSnapshot(store, quotes, opts) {
    try {
        if (!(await store.isMigrated()))
            return null;
        const accounts = await store.accounts();
        if (!accounts.length)
            return null;
        const v = opts.valuation
            ?? await valuate(store, quotes, { deadlineMs: opts.deadlineMs, key: usableKey(await store.rules()) });
        const now = Date.parse(store.now());
        const note = incompleteBecause(v, Number.isFinite(now) ? now : opts.startedAt);
        const finished = Number.isFinite(now) ? now : opts.startedAt;
        const at = hourOf(finished - opts.startedAt > 10 * 60_000 ? finished : opts.startedAt);
        const basis = basisOf(accounts);
        let parts = null;
        try {
            parts = partsOf(v, accounts, await store.balances(), basis);
        }
        catch {
            parts = null;
        }
        let why = note;
        if (why === null && parts && v.total) {
            const sum = Object.values(parts).reduce((n, p) => n + p[0], 0);
            if (Math.abs(sum - v.total.usd) > Math.max(0.01, v.total.usd * 1e-6))
                why = 'a read landed while the hour was taken';
        }
        await store.putSnapshot({
            at, usd: v.total?.usd ?? null, eur: v.total?.eur ?? null, btc: v.total?.btc ?? null,
            complete: why === null, note: why, basis, takenAt: store.now(), parts,
        });
        return { at, complete: why === null, note: why };
    }
    catch {
        return null;
    }
}
