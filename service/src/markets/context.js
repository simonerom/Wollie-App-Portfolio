import { pct, sig } from './analysis.js';
import { friendly, get, num } from './http.js';
const CG = 'https://api.coingecko.com/api/v3';
const FF_WEEK = 'https://nfs.faireconomy.media/ff_calendar_thisweek.json';
export const CALENDAR_SCOPE = 'macro releases and central-bank speeches only — it says NOTHING about '
    + 'a vote, a ruling, a listing or any crypto-specific event: absence from this list is not «unscheduled»';
const FOMC_DECISIONS = ['2026-10-28', '2026-12-09', '2027-01-27', '2027-03-17', '2027-04-28',
    '2027-06-09', '2027-07-28', '2027-09-15', '2027-10-27', '2027-12-08'];
const FOMC_MINUTES = ['2026-10-07', '2026-11-18', '2026-12-30'];
export const CG_ID = {
    BTC: 'bitcoin', ETH: 'ethereum', SOL: 'solana', SUI: 'sui', NIL: 'nillion', IOTX: 'iotex',
    XRP: 'ripple', ADA: 'cardano', DOGE: 'dogecoin', DOT: 'polkadot', LTC: 'litecoin',
    LINK: 'chainlink', AVAX: 'avalanche-2', TON: 'the-open-network', TRX: 'tron', ATOM: 'cosmos',
    UNI: 'uniswap', ARB: 'arbitrum', OP: 'optimism', BNB: 'binancecoin', AAVE: 'aave', NEAR: 'near',
    POL: 'polygon-ecosystem-token', WAL: 'walrus-2', DEEP: 'deep',
};
const memo = new Map();
export function _resetContext() {
    memo.clear();
}
async function remembered(key, ttlMs, now, read) {
    const hit = memo.get(key);
    if (hit && now - hit.at < ttlMs)
        return hit.value;
    const value = await read();
    memo.set(key, { at: now, value });
    return value;
}
const nextOf = (days, today) => days.find((d) => d >= today) ?? null;
export function upcoming(rows, now, max = 10) {
    return (Array.isArray(rows) ? rows : [])
        .map((r) => ({ at: Date.parse(String(r?.date ?? '')), r }))
        .filter(({ at, r }) => Number.isFinite(at) && at >= now - 3_600_000
        && ['High', 'Medium'].includes(String(r?.impact)) && ['USD', 'EUR'].includes(String(r?.country)))
        .sort((a, b) => a.at - b.at).slice(0, max)
        .map(({ at, r }) => ({
        time: `${new Date(at).toISOString().slice(0, 16)}Z`, currency: String(r.country),
        impact: String(r.impact).toLowerCase(), title: String(r.title ?? '').slice(0, 60),
        ...(r.forecast ? { forecast: String(r.forecast).slice(0, 12) } : {}),
        ...(r.previous ? { previous: String(r.previous).slice(0, 12) } : {}),
    }));
}
export async function marketContext(bases, ctx) {
    const now = (ctx.deps?.now ?? Date.now)();
    const today = new Date(now).toISOString().slice(0, 10);
    const notEvaluated = [];
    const out = {};
    const ids = [...new Set(bases.map((b) => CG_ID[b]).filter(Boolean))];
    const unlisted = bases.filter((b) => !CG_ID[b]);
    const [global, rows, week] = await Promise.all([
        remembered('global', 600_000, now, async () => (await get(`${CG}/global`, {}, { ...ctx, timeoutMs: 6000 })).data)
            .catch((e) => { notEvaluated.push(`the market's totals: ${friendly(e, 'the aggregator')}`); return null; }),
        ids.length
            ? remembered(`markets:${ids.join(',')}`, 60_000, now, async () => (await get(`${CG}/coins/markets`, { vs_currency: 'usd', ids: ids.join(','), price_change_percentage: '24h,7d' }, { ...ctx, timeoutMs: 6000 })).data)
                .catch((e) => { notEvaluated.push(`the coins' rows: ${friendly(e, 'the aggregator')}`); return null; })
            : Promise.resolve(null),
        remembered('ff-week', 3_600_000, now, async () => (await get(FF_WEEK, {}, { ...ctx, timeoutMs: 6000 })).data)
            .catch((e) => { notEvaluated.push(`this week's releases: ${friendly(e, 'the calendar')}`); return null; }),
    ]);
    const g = global?.data;
    if (g) {
        out.market = {
            btc_dominance_pct: pct(num(g.market_cap_percentage?.btc)),
            total_cap_usd: sig(num(g.total_market_cap?.usd), 3),
            total_cap_24h_pct: pct(num(g.market_cap_change_percentage_24h_usd)),
            total_volume_24h_usd: sig(num(g.total_volume?.usd), 3),
            source: 'CoinGecko — every venue it lists, unverified ones included',
        };
    }
    if (Array.isArray(rows)) {
        out.coins = rows.map((r) => {
            const [cap, vol] = [num(r?.market_cap), num(r?.total_volume)];
            return {
                symbol: String(r?.symbol ?? '').toUpperCase(), price_usd: sig(num(r?.current_price)),
                chg_24h_pct: pct(num(r?.price_change_percentage_24h_in_currency)),
                chg_7d_pct: pct(num(r?.price_change_percentage_7d_in_currency)),
                cap_usd: sig(cap, 3), cap_rank: num(r?.market_cap_rank), volume_24h_usd: sig(vol, 3),
                volume_to_cap: cap && vol !== null && cap > 0 ? sig(vol / cap, 2) : null,
                from_high_pct: pct(num(r?.ath_change_percentage)),
            };
        });
    }
    if (unlisted.length)
        notEvaluated.push(`no aggregator row for ${unlisted.join(', ')} (not in the known list)`);
    out.calendar = {
        scope: CALENDAR_SCOPE,
        this_week: week === null ? null : upcoming(week, now),
        next_fed_decision: nextOf(FOMC_DECISIONS, today), next_fed_minutes: nextOf(FOMC_MINUTES, today),
        fed_time: 'statement 14:00 US Eastern',
    };
    if (notEvaluated.length)
        out.not_evaluated = notEvaluated;
    return out;
}
