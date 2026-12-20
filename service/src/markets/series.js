import { INTERVAL_MS, bytesOf, rowsOf, tail, toSeries } from './candles.js';
import * as binance from './venues/binance.js';
export class StalePair extends Error {
    pair;
    lastClosed;
    constructor(pair, lastClosed) {
        super(`${pair} has not traded recently on ${binance.LABEL} — it looks halted`);
        this.pair = pair;
        this.lastClosed = lastClosed;
        this.name = 'StalePair';
    }
}
const CACHE_BYTES = 8 * 1024 * 1024;
const KEEP_CANDLES = 3400;
const PAIR_TTL_MS = 24 * 3600 * 1000;
const MISS_TTL_MS = 3600 * 1000;
const cache = new Map();
const inflight = new Map();
const pairOf = new Map();
export function _resetSeries() {
    cache.clear();
    inflight.clear();
    pairOf.clear();
}
function remember(key, s, whole) {
    cache.delete(key);
    cache.set(key, { series: { ...tail(s, KEEP_CANDLES), forming: null }, whole });
    let total = 0;
    for (const v of cache.values())
        total += bytesOf(v.series);
    for (const k of cache.keys()) {
        if (total <= CACHE_BYTES)
            break;
        total -= bytesOf(cache.get(k).series);
        cache.delete(k);
    }
}
async function cold(pair, interval, want, ctx) {
    const step = INTERVAL_MS[interval];
    const first = await binance.klines(pair, interval, { limit: Math.min(binance.MAX_ROWS, want + 1) }, ctx);
    const rows = [...first.rows];
    let whole = first.rows.length < Math.min(binance.MAX_ROWS, want + 1);
    let left = want + 1 - first.rows.length;
    if (!whole && left > 0 && rows.length) {
        const oldest = Math.min(...rows.map((r) => r.t));
        const sizes = [];
        for (; left > 0; left -= binance.MAX_ROWS)
            sizes.push(Math.min(binance.MAX_ROWS, left));
        const older = await Promise.all(sizes.map((limit, k) => binance.klines(pair, interval, {
            limit, endTime: oldest - step - k * binance.MAX_ROWS * step,
        }, ctx)));
        older.forEach((p, k) => { rows.push(...p.rows); if (p.rows.length < sizes[k])
            whole = true; });
    }
    return { rows, serverNow: first.serverNow, whole };
}
async function load(pair, interval, want, ctx) {
    const deviceNow = (ctx.deps?.now ?? Date.now)();
    const step = INTERVAL_MS[interval];
    const key = `binance|${pair}|${interval}`;
    const had = cache.get(key);
    let rows;
    let serverNow;
    let whole = false;
    const lastT = had && had.series.t.length ? had.series.t[had.series.t.length - 1] : null;
    if (had && lastT !== null && (had.series.t.length >= want || had.whole)
        && deviceNow - lastT < (binance.MAX_ROWS - 2) * step) {
        const fresh = await binance.klines(pair, interval, { startTime: lastT, limit: binance.MAX_ROWS }, ctx);
        rows = [...rowsOf(had.series), ...fresh.rows];
        serverNow = fresh.serverNow;
        whole = had.whole;
    }
    else {
        ({ rows, serverNow, whole } = await cold(pair, interval, want, ctx));
    }
    const now = serverNow ?? deviceNow;
    const merged = toSeries(rows, interval, now);
    const n = merged.t.length;
    if (n === 0 || merged.t[n - 1] + 3 * step < now) {
        cache.delete(key);
        throw new StalePair(pair, n ? merged.t[n - 1] : 0);
    }
    remember(key, merged, whole);
    return { venue: binance.LABEL, pair, series: tail(merged, want), now };
}
export function loadSeries(pair, interval, want, ctx = {}) {
    const key = `${pair}|${interval}|${want}`;
    const running = inflight.get(key);
    if (running)
        return running;
    const p = load(pair, interval, want, ctx).finally(() => { inflight.delete(key); });
    inflight.set(key, p);
    return p;
}
export async function loadFor(symbol, interval, want, ctx = {}) {
    const base = binance.ticker(symbol);
    if (!base)
        return null;
    const deviceNow = (ctx.deps?.now ?? Date.now)();
    const known = pairOf.get(base);
    const fresh = known && deviceNow - known.at < (known.pair === null ? MISS_TTL_MS : PAIR_TTL_MS);
    if (fresh && known.pair === null)
        return null;
    let halted = null;
    for (const pair of fresh ? [known.pair] : binance.pairsFor(base)) {
        try {
            const loaded = await loadSeries(pair, interval, want, ctx);
            pairOf.set(base, { pair, at: fresh ? known.at : deviceNow });
            return loaded;
        }
        catch (e) {
            if (e instanceof StalePair) {
                halted ??= e;
                continue;
            }
            if (e instanceof binance.NoSuchPair)
                continue;
            throw e;
        }
    }
    pairOf.delete(base);
    if (halted)
        throw halted;
    pairOf.set(base, { pair: null, at: deviceNow });
    return null;
}
