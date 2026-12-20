import { MIN_CANDLES, WANT, THIN_TRADES_PER_HOUR, digest } from './digest.js';
import { HttpError } from './http.js';
import { positioning } from './positioning.js';
import { StalePair, loadFor } from './series.js';
import { ticker } from './venues/binance.js';
export const MARKET_WAIT_MS = 2_500;
export const MARKET_READ_DEADLINE_MS = 20_000;
export const MARKET_TTL_MS = 5 * 60_000;
export const MARKET_RETRY_MS = 60_000;
const MAX_ENTRIES = 200;
export function marketSymbol(symbol) {
    const s = typeof symbol === 'string' ? symbol : '';
    return /^[A-Z0-9]{1,15}$/.test(s) && ticker(s) === s ? s : null;
}
export function identityOf(venuePrice, aggregatorUsd) {
    if (aggregatorUsd === null || aggregatorUsd === undefined || !(aggregatorUsd > 0) || !(venuePrice > 0))
        return 'unverified';
    const ratio = venuePrice / aggregatorUsd;
    if (!Number.isFinite(ratio))
        return 'unverified';
    return ratio >= 0.8 && ratio <= 1.25 ? 'ok' : 'mismatch';
}
const numOr = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const objOr = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);
const at = (v, i) => (Array.isArray(v) ? v[i] : undefined);
export function spotOf(d, loaded, base) {
    const s = loaded.series;
    const n = s.c.length;
    const thin = 'tape' in d;
    const volume = objOr(d.volume);
    const tape = objOr(d.tape);
    const data = objOr(d.data);
    const tapeHours = /^(\d+) hours$/.exec(String(tape?.on ?? ''));
    const chg = objOr(d.chg);
    const trend = objOr(d.trend);
    const order = trend?.ma_order;
    return {
        kind: 'ok', base, pair: loaded.pair, quote: loaded.pair.slice(base.length) || 'USDT', venue: loaded.venue,
        price: s.forming?.c ?? s.c[n - 1], readAt: loaded.now, lastClosed: String(data?.last_closed ?? ''),
        thin, thinBelow: THIN_TRADES_PER_HOUR,
        quote24h: numOr(thin ? tape?.quote_24h : volume?.quote_24h),
        usualX: thin ? null : numOr(volume?.day_x),
        usualRank: thin ? null : numOr(volume?.day_rank),
        takerSpot: thin ? null : numOr(at(volume?.taker_buy20, 0)),
        takerSpotRank: thin ? null : numOr(at(volume?.taker_buy20, 1)),
        tradesPerHour: thin ? numOr(tape?.trades_per_hour) : null,
        quietPct: thin ? numOr(tape?.quiet_hours_pct) : null,
        quietBelow: thin ? numOr(tape?.quiet_below) : null,
        tapeDays: thin && tapeHours ? Math.max(1, Math.round(Number(tapeHours[1]) / 24)) : null,
        chg24h: numOr(at(chg?.['24h'], 0)),
        maOrder: order === 'up' || order === 'down' || order === 'mixed' ? order : null,
        vsSma200Pct: numOr(trend?.vs_sma200_pct),
    };
}
export function perpOf(p) {
    if ('none' in p)
        return { kind: 'none' };
    if ('unavailable' in p)
        return { kind: 'failed' };
    const funding = objOr(p.funding);
    const oi = objOr(p.oi_change);
    if (!funding && !oi)
        return { kind: 'failed' };
    const taker = objOr(p.taker_buy_24h);
    return {
        kind: 'ok', contract: String(p.contract ?? ''),
        oiPct: numOr(oi?.pct), oiRank: numOr(at(oi?.rank, 0)),
        fundingPct8h: numOr(funding?.predicted_pct_8h), fundingRank: numOr(funding?.rank_90d),
        fundingElapsedPct: numOr(funding?.period_elapsed_pct), fundingPeriodH: numOr(funding?.period_h),
        neutralPct8h: numOr(funding?.neutral_default_pct_8h),
        takerPerp: numOr(taker?.perp),
    };
}
function failedOf(e) {
    if (e instanceof StalePair)
        return { kind: 'halted', pair: e.pair };
    if (e instanceof HttpError && (e.status === 451 || e.status === 403))
        return { kind: 'failed', why: 'refused' };
    if (e instanceof HttpError && (e.status === 429 || e.status === 418))
        return { kind: 'failed', why: 'limited' };
    return { kind: 'failed', why: 'unreached' };
}
async function readSpot(base, ctx) {
    let loaded;
    try {
        loaded = await loadFor(base, '1h', WANT['1h'], ctx);
    }
    catch (e) {
        return failedOf(e);
    }
    if (!loaded)
        return { kind: 'unlisted' };
    try {
        const d = digest({
            symbol: base, pair: loaded.pair, venue: loaded.venue, interval: '1h', page: loaded.series,
            hourly: loaded.series, daily: null, btc: null, now: loaded.now, sections: new Set(['volume', 'chg', 'trend']),
            identity: 'unverified',
        });
        if (!('error' in d))
            return spotOf(d, loaded, base);
        return loaded.series.t.length < MIN_CANDLES ? { kind: 'short', pair: loaded.pair }
            : { kind: 'gappy', pair: loaded.pair, missing: loaded.series.gaps };
    }
    catch {
        return { kind: 'failed', why: 'unreached' };
    }
}
async function readPerp(base, ctx) {
    try {
        return perpOf(await positioning(base, ctx, null));
    }
    catch {
        return { kind: 'failed' };
    }
}
const own = (e) => ({
    spot: e.spot ?? { kind: 'pending' },
    perp: e.perp ?? (e.spot === null || e.spot.kind === 'ok' ? { kind: 'pending' } : { kind: 'skipped' }),
});
const ttlOf = (e) => ((e.spot?.kind === 'failed' && e.spot.why !== 'refused') || e.spot?.kind === 'halted'
    || e.perp?.kind === 'failed' ? MARKET_RETRY_MS : MARKET_TTL_MS);
const OFFLINE_READ = { spot: { kind: 'failed', why: 'unreached' }, perp: { kind: 'skipped' } };
export function createCoinMarket(opts = {}) {
    const deps = opts.deps;
    const now = () => (deps?.now ?? Date.now)();
    const waitMs = opts.waitMs ?? MARKET_WAIT_MS;
    const memo = new Map();
    const snapshot = (e) => {
        const cur = own(e);
        const p = e.prev && now() - e.prev.at < MARKET_TTL_MS + MARKET_RETRY_MS ? e.prev.read : null;
        if (!p)
            return cur;
        const spotLost = cur.spot.kind === 'pending' || cur.spot.kind === 'failed';
        const perpLost = cur.spot.kind === 'ok' && (cur.perp.kind === 'pending' || cur.perp.kind === 'failed') && p.perp.kind === 'ok';
        return spotLost || perpLost ? p : cur;
    };
    function start(base, prior) {
        const prev = !prior ? null : prior.spot?.kind === 'ok' ? { at: prior.at, read: own(prior) } : prior.prev;
        const e = { at: now(), spot: null, perp: null, settled: false, done: Promise.resolve(), prev };
        const ctx = { deps, deadline: e.at + MARKET_READ_DEADLINE_MS };
        e.done = (async () => {
            e.spot = await readSpot(base, ctx);
            e.perp = e.spot.kind === 'ok' ? await readPerp(base, ctx) : { kind: 'skipped' };
        })().catch(() => {
            e.spot ??= { kind: 'failed', why: 'unreached' };
            e.perp ??= { kind: 'failed' };
        }).finally(() => {
            e.settled = true;
            if (!(e.spot?.kind === 'failed' || (e.spot?.kind === 'ok' && e.perp?.kind === 'failed')))
                e.prev = null;
        });
        return e;
    }
    return {
        ask(symbol, o = {}) {
            const asked = Date.now();
            const base = opts.offline ? null : marketSymbol(symbol);
            if (opts.offline || base === null) {
                const answer = opts.offline ? OFFLINE_READ : { spot: { kind: 'unlisted' }, perp: { kind: 'skipped' } };
                return { read: () => Promise.resolve(answer) };
            }
            let e = memo.get(base);
            let replaced;
            if (e && e.settled) {
                const age = now() - e.at;
                const fresh = age < ttlOf(e) && !(o.force === true && age >= (o.floorMs ?? 0));
                if (!fresh) {
                    replaced = e;
                    e = undefined;
                }
            }
            if (!e)
                e = start(base, replaced);
            memo.delete(base);
            memo.set(base, e);
            for (const k of memo.keys()) {
                if (memo.size <= MAX_ENTRIES)
                    break;
                memo.delete(k);
            }
            const entry = e;
            return {
                read: () => (entry.settled ? Promise.resolve(snapshot(entry)) : new Promise((resolve) => {
                    let over = false;
                    const finish = () => { if (!over) {
                        over = true;
                        clearTimeout(timer);
                        resolve(snapshot(entry));
                    } };
                    const timer = setTimeout(finish, Math.max(0, asked + waitMs - Date.now()));
                    void entry.done.then(finish, finish);
                })),
            };
        },
        _reset() { memo.clear(); },
    };
}
