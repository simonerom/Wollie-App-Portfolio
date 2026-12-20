import { absMoves, pct, percentRank, sig, sortedFinite, whole } from './analysis.js';
import { HttpError, friendly, get, num } from './http.js';
const API = 'https://fapi.binance.com';
const HOUR = 3_600_000;
export const VENUE = 'Binance USDⓈ-M futures';
const NEUTRAL_PCT_8H = 0.01;
export class NoPerp extends Error {
    base;
    constructor(base) {
        super(`no perpetual contract for ${base}`);
        this.base = base;
        this.name = 'NoPerp';
    }
}
const contractOf = new Map();
export function _resetPositioning() {
    contractOf.clear();
}
const missing = (e) => e instanceof HttpError && e.status === 400 && e.body.includes('-1121');
async function premiumIndex(base, ctx) {
    const known = contractOf.get(base);
    if (known === null)
        throw new NoPerp(base);
    for (const contract of known ? [known] : [`${base}USDT`, `1000${base}USDT`]) {
        try {
            const got = await get(`${API}/fapi/v1/premiumIndex`, { symbol: contract }, ctx);
            contractOf.set(base, contract);
            return { contract, data: got.data, serverNow: got.serverNow };
        }
        catch (e) {
            if (!missing(e))
                throw e;
        }
    }
    contractOf.set(base, null);
    throw new NoPerp(base);
}
export function fundingHistory(rows) {
    const list = (Array.isArray(rows) ? rows : [])
        .filter((r) => (r?.rateType ?? 'Regular') === 'Regular')
        .map((r) => ({ t: num(r?.fundingTime), rate: num(r?.fundingRate) }))
        .filter((r) => r.t !== null && r.rate !== null)
        .sort((a, b) => a.t - b.t);
    const hours = list.map((r, i) => (i ? Math.round((r.t - list[i - 1].t) / HOUR) : 0));
    if (hours.length > 1)
        hours[0] = hours[1];
    const sane = (h) => h >= 1 && h <= 24;
    const last = hours.length ? hours[hours.length - 1] : 8;
    return { per8h: list.map((r, i) => (sane(hours[i]) ? r.rate * (8 / hours[i]) * 100 : NaN)).filter(Number.isFinite),
        periodH: sane(last) ? last : 8 };
}
export function openInterest(rows) {
    const list = (Array.isArray(rows) ? rows : [])
        .map((r) => ({ t: num(r?.timestamp), oi: num(r?.sumOpenInterest) }))
        .filter((r) => r.t !== null && r.oi !== null && r.oi > 0)
        .sort((a, b) => a.t - b.t);
    return { t: list.map((r) => r.t), oi: list.map((r) => r.oi) };
}
export function oiChange(oi, len, label) {
    if (oi.length <= len || len < 1)
        return { pct: null, rank: [null, 'the venue\'s open-interest history is shorter than the window'] };
    const change = oi[oi.length - 1] / oi[oi.length - 1 - len] - 1;
    const nEff = (oi.length - len) / len;
    return { pct: pct(change * 100),
        rank: nEff >= 15 ? [whole(percentRank(absMoves(oi, len), Math.abs(change))), `${label}, n_eff ${Math.floor(nEff)}`]
            : [null, `too few independent windows (${Math.floor(nEff)})`] };
}
function takerShareOf(rows, count, now) {
    const closed = (Array.isArray(rows) ? rows : []).filter((k) => Array.isArray(k) && (num(k[6]) ?? Infinity) < now);
    let q = 0;
    let tq = 0;
    for (const k of closed.slice(-count)) {
        const [a, b] = [num(k[7]), num(k[10])];
        if (a === null || b === null)
            return null;
        q += a;
        tq += b;
    }
    return q > 0 ? tq / q : null;
}
export async function positioning(base, ctx, spotTaker24h = null) {
    let head;
    try {
        head = await premiumIndex(base, ctx);
    }
    catch (e) {
        if (e instanceof NoPerp)
            return { venue: VENUE, none: `${base} has no USDT perpetual on this venue — no derivatives data` };
        return { venue: VENUE, unavailable: friendly(e, 'derivatives data') };
    }
    const { contract, data } = head;
    const now = head.serverNow ?? (ctx.deps?.now ?? Date.now)();
    const notes = [];
    const [funding, hist, perp] = await Promise.all([
        get(`${API}/fapi/v1/fundingRate`, { symbol: contract, limit: 1000 }, ctx).then((g) => fundingHistory(g.data), () => null),
        get(`${API}/futures/data/openInterestHist`, { symbol: contract, period: '1h', limit: 500 }, ctx)
            .then((g) => openInterest(g.data), () => null),
        get(`${API}/fapi/v1/klines`, { symbol: contract, interval: '1h', limit: 26 }, ctx).then((g) => g.data, () => null),
    ]);
    const out = { venue: VENUE, contract };
    const predicted = num(data?.lastFundingRate);
    const next = num(data?.nextFundingTime);
    if (predicted !== null && funding && funding.per8h.length >= 30) {
        const { per8h: settled, periodH } = funding;
        const recent = settled.slice(-Math.round((90 * 24) / periodH));
        const per8h = predicted * (8 / periodH) * 100;
        out.funding = {
            predicted_pct_8h: sig(per8h, 3),
            ...(next !== null ? { period_elapsed_pct: whole(Math.min(100, Math.max(0, (1 - (next - now) / (periodH * HOUR)) * 100))) } : {}),
            rank_90d: whole(percentRank(sortedFinite(recent), per8h)),
            last_settled_pct_8h: sig(settled[settled.length - 1], 3),
            neutral_default_pct_8h: NEUTRAL_PCT_8H,
            period_h: periodH,
        };
    }
    else {
        notes.push('funding: the contract\'s settlement history did not arrive');
    }
    const [mark, index] = [num(data?.markPrice), num(data?.indexPrice)];
    if (mark !== null && index !== null && index > 0)
        out.premium_bps = pct((mark / index - 1) * 1e4);
    if (hist && hist.oi.length > 24) {
        out.oi_change = { window: '24h', unit: 'contracts', ...oiChange(hist.oi, 24, `24h changes over ${Math.round(hist.oi.length / 24)} days`) };
    }
    else {
        notes.push('open interest: the venue\'s history did not arrive');
    }
    const perpTaker = takerShareOf(perp, 24, now);
    if (perpTaker !== null)
        out.taker_buy_24h = { spot: sig(spotTaker24h, 3), perp: sig(perpTaker, 3) };
    if (notes.length)
        out.not_evaluated = notes;
    return out;
}
export async function oiSince(base, t0, ctx) {
    let head;
    try {
        head = await premiumIndex(base, ctx);
    }
    catch {
        return null;
    }
    const now = head.serverNow ?? (ctx.deps?.now ?? Date.now)();
    const elapsed = now - t0;
    const [period, step] = elapsed <= 40 * HOUR ? ['5m', 300_000] : ['1h', HOUR];
    let series;
    try {
        series = openInterest((await get(`${API}/futures/data/openInterestHist`, { symbol: head.contract, period, limit: 500 }, ctx)).data);
    }
    catch {
        return null;
    }
    const len = Math.max(1, Math.round(elapsed / step));
    if (!series.oi.length || series.t[0] > t0)
        return null;
    const mins = Math.round((len * step) / 60_000);
    return { contract: head.contract, unit: 'contracts', ...oiChange(series.oi, len, `${mins}-minute changes on ${period} buckets`) };
}
