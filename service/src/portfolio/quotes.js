import { DeadlineError, get, HttpError, num } from '../markets/http.js';
import { KNOWN } from './known.js';
import { PortfolioError, blank, checkSymbol } from './validate.js';
const CG = 'https://api.coingecko.com/api/v3';
const HOST = 'api.coingecko.com';
export const SOURCE = 'CoinGecko';
export const MEMO_MS = 60_000;
export const FORCE_FLOOR_MS = 10_000;
export const PAGE_DEADLINE_MS = 4_000;
export const LIMB_DEADLINE_MS = 10_000;
export const RESOLVE_DEADLINE_MS = 4_000;
export const DEMO_HEADER = 'x-cg-demo-api-key';
export const DEMO_BUCKET = 'api.coingecko.com#demo';
const REJECTED_REST_MS = 3_600_000;
const LIMITED_REST_MS = 600_000;
const trouble = new Map();
function bucketOf(key) {
    let h = 2166136261;
    for (let i = 0; i < key.length; i += 1)
        h = Math.imul(h ^ key.charCodeAt(i), 16777619) >>> 0;
    return `${DEMO_BUCKET}:${h.toString(16)}`;
}
const REFUSED = [400, 401, 403];
const lastCheck = new Map();
export const RECHECK_MS = 600_000;
export function mayRecheck(key, now = Date.now()) {
    const at = lastCheck.get(key);
    if (at !== undefined && now - at < RECHECK_MS)
        return false;
    lastCheck.set(key, now);
    return true;
}
export function keyTrouble(key, now = Date.now()) {
    if (!key)
        return null;
    const t = trouble.get(key);
    return t && now < t.until ? t : null;
}
export class QuotesOffline extends Error {
    constructor() {
        super('prices are offline here');
        this.name = 'QuotesOffline';
    }
}
const inflight = new Map();
const recentById = new Map();
const namesSeen = new Map();
export function _resetQuotes() {
    inflight.clear();
    recentById.clear();
    namesSeen.clear();
    trouble.clear();
    lastCheck.clear();
}
const own = (o, k) => typeof o === 'object' && o !== null && Object.prototype.hasOwnProperty.call(o, k);
function nameFor(symbol, name) {
    const n = typeof name === 'string' ? name.trim().slice(0, 80) : '';
    return n && n.toUpperCase() !== symbol ? n : null;
}
function within(p, ms) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new DeadlineError(HOST)), Math.max(0, ms));
        p.then((v) => { clearTimeout(timer); resolve(v); }, (e) => { clearTimeout(timer); reject(e); });
    });
}
export function createQuotes(opts = {}) {
    const deps = opts.deps;
    const now = () => (deps?.now ?? Date.now)();
    async function cg(path, params, deadlineMs, key) {
        const base = { deps, deadline: now() + deadlineMs, timeoutMs: deadlineMs };
        if (key && keyTrouble(key, now()) === null) {
            try {
                const got = await get(`${CG}${path}`, params, { ...base, headers: { [DEMO_HEADER]: key }, bucket: bucketOf(key) });
                if (trouble.get(key)?.problem === 'limited')
                    trouble.delete(key);
                return got;
            }
            catch (e) {
                if (!(e instanceof HttpError) || ![...REFUSED, 429].includes(e.status))
                    throw e;
                if (e.body !== 'in penalty') {
                    const limited = e.status === 429;
                    const rest = limited ? Math.max(60_000, (e.retryAfterS ?? 0) * 1000, LIMITED_REST_MS) : REJECTED_REST_MS;
                    trouble.set(key, { problem: limited ? 'limited' : 'rejected', at: new Date(now()).toISOString(),
                        until: now() + rest });
                }
            }
        }
        return get(`${CG}${path}`, params, base);
    }
    async function checkKey(key, deadlineMs = RESOLVE_DEADLINE_MS) {
        if (opts.offline)
            return 'unknown';
        try {
            await get(`${CG}/ping`, {}, { deps, deadline: now() + deadlineMs, timeoutMs: deadlineMs,
                headers: { [DEMO_HEADER]: key }, bucket: bucketOf(key) });
            trouble.delete(key);
            return 'ok';
        }
        catch (e) {
            if (e instanceof HttpError && REFUSED.includes(e.status)) {
                trouble.set(key, { problem: 'rejected', at: new Date(now()).toISOString(), until: now() + REJECTED_REST_MS });
                return 'rejected';
            }
            return 'unknown';
        }
    }
    async function fetchPrices(ids, deadlineMs, key) {
        const { data } = await cg('/simple/price', {
            ids: ids.join(','), vs_currencies: 'usd,eur,btc', include_24hr_change: 'true', precision: 'full',
        }, deadlineMs, key);
        const fetchedAt = new Date(now()).toISOString();
        const quotes = {};
        for (const id of ids) {
            if (!own(data, id))
                continue;
            const row = data[id];
            const q = {
                usd: num(row?.usd), eur: num(row?.eur), btc: num(row?.btc),
                usd24h: num(row?.usd_24h_change), eur24h: num(row?.eur_24h_change), btc24h: num(row?.btc_24h_change),
            };
            if (q.usd === null && q.eur === null && q.btc === null)
                continue;
            quotes[id] = q;
            recentById.set(id, { quote: q, fetchedAt });
        }
        return { quotes, fetchedAt };
    }
    async function getQuotes(ids, deadlineMs, o = {}) {
        const want = [...new Set(ids.filter((id) => typeof id === 'string' && !blank(id)).map((id) => id.trim()))];
        if (!want.length)
            return { quotes: {}, fetchedAt: new Date(now()).toISOString() };
        if (opts.offline)
            throw new QuotesOffline();
        if (!want.includes('bitcoin'))
            want.push('bitcoin');
        want.sort();
        const keyed = !!o.key && keyTrouble(o.key, now()) === null;
        const key = `${want.join(',')}|${keyed ? bucketOf(o.key) : '-'}`;
        const at = now();
        const minAge = o.force === true ? FORCE_FLOOR_MS : MEMO_MS;
        let memo = inflight.get(key);
        if (memo === undefined || (memo.settled && at - memo.at >= minAge)) {
            const mine = { at, promise: fetchPrices(want, deadlineMs, o.key), settled: false };
            inflight.set(key, mine);
            mine.promise.then(() => { mine.settled = true; }, () => {
                mine.settled = true;
                if (inflight.get(key) === mine)
                    inflight.delete(key);
            });
            memo = mine;
        }
        return within(memo.promise, deadlineMs);
    }
    async function checkCoin(coin, deadlineMs, key) {
        const id = coin.trim().toLowerCase();
        if (!/^[a-z0-9][a-z0-9-]{0,99}$/.test(id)) {
            throw new PortfolioError('bad_coin', "coin is a CoinGecko id like 'nillion', never a ticker", 'coin');
        }
        if (opts.offline)
            throw new PortfolioError('coin_unchecked', 'CoinGecko cannot be asked from here', 'coin');
        let data;
        try {
            ({ data } = await cg('/simple/price', { ids: id, vs_currencies: 'usd' }, deadlineMs, key));
        }
        catch {
            throw new PortfolioError('coin_unchecked', 'CoinGecko did not answer the check of that id — try again in a minute, or save without coin', 'coin');
        }
        if (!own(data, id) || num(data[id]?.usd) === null) {
            throw new PortfolioError('bad_coin', "CoinGecko does not know that id — coin is a CoinGecko id like 'nillion', never a ticker", 'coin');
        }
        const known = Object.values(KNOWN).find((k) => k.id === id);
        return { coinId: id, name: known ? known.name : namesSeen.get(id) ?? null };
    }
    async function resolve(symbol, o = {}) {
        const sym = checkSymbol(symbol);
        const deadlineMs = o.deadlineMs ?? RESOLVE_DEADLINE_MS;
        if (!blank(o.coin))
            return { symbol: sym, ...(await checkCoin(String(o.coin), deadlineMs, o.key)) };
        if (own(KNOWN, sym))
            return { symbol: sym, coinId: KNOWN[sym].id, name: KNOWN[sym].name };
        try {
            if (opts.offline)
                throw new QuotesOffline();
            const { data } = await cg('/search', { query: sym }, deadlineMs, o.key);
            const coins = Array.isArray(data?.coins) ? data.coins : [];
            const exact = coins
                .filter((c) => typeof c?.id === 'string' && c.id && String(c?.symbol ?? '').toUpperCase() === sym)
                .map((c, i) => ({ c, i, rank: num(c.market_cap_rank) }))
                .sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity) || a.i - b.i)
                .slice(0, 3)
                .map(({ c, rank }) => ({ id: String(c.id), name: nameFor(sym, c.name), rank }));
            for (const c of exact)
                namesSeen.set(c.id, c.name);
            if (!exact.length)
                return { symbol: sym, coinId: null, name: null };
            return { symbol: sym, coinId: exact[0].id, name: exact[0].name, ...(exact.length > 1 ? { candidates: exact } : {}) };
        }
        catch {
            return { symbol: sym, coinId: null, name: null, failed: true };
        }
    }
    function recent(id) {
        return recentById.get(id) ?? null;
    }
    return { get: getQuotes, resolve, recent, checkKey };
}
