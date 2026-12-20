import { absMoves, alignedReturns, atr, bollingerPctB, corrBeta, deseasonalize, efficiencyRatio, ema, lastBreakout, macd, median, pct, percentRank, placements, probe as probeFreq, realizedVol, rollingMedian, rollingTakerShare, rsi, sig, sma, sortedFinite, takerShare, trueRange, upShare, whole, zigzag, } from './analysis.js';
import { INTERVAL_MS } from './candles.js';
import { historyBlock } from './history.js';
import { liquidityBlock, tapeOf } from './liquidity.js';
import { confluence, fibRetracements, pivots, roundNumbers, structureOf, supertrend, sweeps, volumeNodes, zoneTests } from './structure.js';
export const ANALYSIS_INTERVALS = ['15m', '1h', '4h', '1d'];
export const SECTIONS = ['chg', 'trend', 'volume', 'swing', 'breakout', 'volatility', 'vs_btc',
    'momentum', 'levels', 'liquidity', 'history'];
export const DEFAULT_SECTIONS = ['chg', 'trend', 'volume', 'swing', 'breakout',
    'volatility', 'vs_btc'];
export const BY_NAME_ONLY = ['history'];
export const PAGE = 999;
export const HOURLY = 2160;
export const WANT = { '15m': 3 * PAGE, '1h': HOURLY, '4h': PAGE, '1d': PAGE };
export const MIN_CANDLES = 250;
const MAX_GAP_SHARE = 0.05;
const SWING_ATR_MULT = 4;
const MIN_PLACEMENTS = 8;
export const THIN_TRADES_PER_HOUR = 300;
const thinTape = (tape) => {
    const perHour = tape?.trades_per_hour ?? NaN;
    return Number.isFinite(perHour) && perHour < THIN_TRADES_PER_HOUR;
};
export function isThin(s) {
    return thinTape(tapeOf(s));
}
export function quote24h(s) {
    if (!s)
        return null;
    const step = INTERVAL_MS[s.interval];
    if (!(step > 0) || DAY % step !== 0)
        return null;
    const len = DAY / step;
    const n = s.t.length;
    if (n < len)
        return null;
    if (s.t[n - 1] - s.t[n - len] !== (len - 1) * step)
        return null;
    let sum = 0;
    for (let i = n - len; i < n; i += 1) {
        if (!Number.isFinite(s.q[i]))
            return null;
        sum += s.q[i];
    }
    return sum;
}
const WIDE_RANGE = 1.5;
export const BREAKOUT_TYPICAL_RANK = { wide_range_candles: 68, all_candles: 62 };
const DAY = 86_400_000;
const HORIZON_MS = { '24h': DAY, '7d': 7 * DAY, '30d': 30 * DAY };
const RV_WINDOWS = {
    '15m': [96, 960], '1h': [24, 720], '4h': [42, 540], '1d': [30, 365],
};
const CHG = {
    '15m': [['1h', 3_600_000], ['24h', DAY], ['7d', 7 * DAY]],
    '1h': [['1h', 3_600_000], ['24h', DAY], ['7d', 7 * DAY]],
    '4h': [['4h', 14_400_000], ['24h', DAY], ['7d', 7 * DAY]],
    '1d': [['1d', DAY], ['7d', 7 * DAY], ['30d', 30 * DAY]],
};
const iso = (ms) => `${new Date(ms).toISOString().slice(0, 16)}Z`;
const stepOf = (s) => INTERVAL_MS[s.interval];
function grids(inp) {
    const all = [inp.page, inp.hourly, inp.daily].filter((s) => !!s && s.t.length > 1);
    const seen = new Set();
    return all.filter((s) => (seen.has(s.interval) ? false : (seen.add(s.interval), true)))
        .sort((a, b) => stepOf(a) - stepOf(b));
}
function moveAndRank(inp, ms) {
    const gs = grids(inp);
    let value = null;
    for (const g of gs) {
        const len = ms / stepOf(g);
        if (Number.isInteger(len) && len >= 1 && g.c.length > len) {
            value = (g.c[g.c.length - 1] / g.c[g.c.length - 1 - len] - 1) * 100;
            break;
        }
    }
    if (value === null)
        return [null, null];
    for (const g of gs) {
        const len = ms / stepOf(g);
        if (!Number.isInteger(len) || len < 1)
            continue;
        if ((g.c.length - len) / len < 20)
            continue;
        return [pct(value), whole(percentRank(absMoves(g.c, len), Math.abs(value) / 100))];
    }
    return [pct(value), null];
}
function legBlock(p, qn, from, to, thin) {
    const len = to - from + 1;
    const out = { bars: to - from, er: pct(efficiencyRatio(p.c, to - from, to)) };
    if (thin || len < 3)
        return out;
    const n = p.t.length;
    const rankable = n / len >= MIN_PLACEMENTS;
    const rankIn = (roll, value, stat = (e) => roll[e]) => (rankable ? whole(percentRank(placements(n, len, stat), value)) : null);
    const whole_ = rollingMedian(qn, len);
    out.vol_x = sig(whole_[to], 3);
    out.vol_rank = rankIn(whole_, whole_[to]);
    if (len >= 6) {
        const half = Math.floor(len / 2);
        const halves = rollingMedian(qn, half);
        const trend = (e) => halves[e] / halves[e - len + half];
        out.vol_trend = [sig(trend(to), 3), rankIn(halves, trend(to), trend)];
    }
    const shares = rollingTakerShare(p.q, p.tq, len);
    if (Number.isFinite(shares[to]))
        out.taker_buy = [sig(shares[to], 3), rankIn(shares, shares[to])];
    return out;
}
function swingBlock(inp, qn, atrPct, thin) {
    const p = inp.page;
    const n = p.t.length;
    const out = {};
    const threshold = (SWING_ATR_MULT * atrPct) / 100;
    const legs = zigzag(p.h, p.l, threshold);
    const cur = legs[legs.length - 1];
    if (cur) {
        const last = p.c[n - 1];
        const [peak, trough] = cur.dir === 'up' ? [cur.extreme, cur.start] : [cur.start, cur.extreme];
        out.current = {
            dir: cur.dir, from: sig(cur.start), to: sig(cur.extreme), since: iso(p.t[cur.from]),
            to_time: iso(p.t[cur.to]),
            gain_pct: pct((cur.extreme / cur.start - 1) * 100),
            from_peak_pct: pct((last / peak - 1) * 100),
            from_trough_pct: pct((last / trough - 1) * 100),
            leg_flipped: Math.abs(last / cur.extreme - 1) >= threshold / 2,
            ...legBlock(p, qn, cur.from, cur.to, thin),
            ...(!thin && n - 1 - cur.to >= 3
                ? { pullback: { bars: n - 1 - cur.to, vol_x: sig(median(qn, cur.to + 1, n), 3) } } : {}),
        };
    }
    else {
        out.current = null;
    }
    const prev = legs[legs.length - 2];
    if (prev) {
        const b = legBlock(p, qn, prev.from, prev.to, thin);
        out.previous = { dir: prev.dir, move_pct: pct((prev.extreme / prev.start - 1) * 100),
            bars: b.bars, ...(b.vol_x !== undefined ? { vol_x: b.vol_x, vol_rank: b.vol_rank } : {}) };
    }
    if (inp.since !== null && inp.since !== undefined) {
        let from = 0;
        while (from < n && p.t[from] < inp.since)
            from += 1;
        if (from >= n - 2) {
            out.since = { error: 'that moment is not inside the candles read — use a finer interval or a later time' };
        }
        else if (inp.since < p.t[0]) {
            out.since = { error: `that moment is before the candles read (they start ${iso(p.t[0])}) — use a coarser interval` };
        }
        else {
            const move = (p.c[n - 1] / p.o[from] - 1) * 100;
            out.since = { from_time: iso(p.t[from]), from: sig(p.o[from]), move_pct: pct(move),
                dir: move >= 0 ? 'up' : 'down', ...legBlock(p, qn, from, n - 1, thin) };
        }
    }
    return out;
}
function breakoutBlock(p, qn, atr14, thin) {
    const b = lastBreakout(p.h, p.l, p.c);
    if (!b)
        return null;
    const n = p.t.length;
    const out = {
        side: b.side, level: sig(b.level), bars_ago: n - 1 - b.at, time: iso(p.t[b.at]),
        now: (b.side === 'up' ? p.c[n - 1] > b.level : p.c[n - 1] < b.level) ? 'beyond_level' : 'back_inside',
        closes_back_inside: b.closesBack,
        ...(b.failedAt === null ? {} : { first_close_back_after_bars: b.failedAt - b.at }),
    };
    if (thin || !Number.isFinite(qn[b.at]))
        return out;
    const tr = trueRange(p.h, p.l, p.c);
    const wide = (i) => i > 0 && atr14[i - 1] > 0 && tr[i] / atr14[i - 1] >= WIDE_RANGE;
    let peers = [];
    let versus = 'all_candles';
    if (wide(b.at)) {
        for (let i = 1; i < n; i += 1)
            if (i !== b.at && wide(i) && Number.isFinite(qn[i]))
                peers.push(qn[i]);
        if (peers.length >= 20)
            versus = 'wide_range_candles';
        else
            peers = [];
    }
    if (!peers.length)
        peers = Array.from(qn).filter((v, i) => i !== b.at && Number.isFinite(v));
    out.vol_x = sig(qn[b.at], 3);
    out.vol_rank = [whole(percentRank(peers.sort((x, y) => x - y), qn[b.at])), versus];
    out.typical_breakout_rank = BREAKOUT_TYPICAL_RANK[versus];
    return out;
}
function vsBtcBlock(inp) {
    const own = inp.interval === '15m' ? inp.hourly : inp.page;
    const btc = inp.btc;
    if (!own || !btc || own.interval !== btc.interval)
        return null;
    const step = stepOf(own);
    const { ra, rb } = alignedReturns(own.t, own.c, btc.t, btc.c, step);
    const [short, long] = step === 3_600_000 ? [168, 720] : step === 14_400_000 ? [42, 180] : [30, 90];
    const s = corrBeta(ra, rb, short);
    const lg = corrBeta(ra, rb, long);
    if (!s || !lg)
        return null;
    const at = (s, t) => { for (let k = s.t.length - 1; k >= 0 && s.t[k] >= t; k -= 1)
        if (s.t[k] === t)
            return k; return -1; };
    const ratioMove = (ms) => {
        const len = ms / step;
        const end = Math.min(own.t[own.t.length - 1], btc.t[btc.t.length - 1]);
        const [i, j] = [at(own, end), at(btc, end)];
        const [i0, j0] = [at(own, end - ms), at(btc, end - ms)];
        if (!Number.isInteger(len) || i < 0 || j < 0 || i0 < 0 || j0 < 0)
            return null;
        return [(own.c[i] / own.c[i0] - 1) * 100, (btc.c[j] / btc.c[j0] - 1) * 100];
    };
    const d1 = ratioMove(DAY);
    const d7 = ratioMove(7 * DAY);
    const rs = (m) => (m ? pct(((1 + m[0] / 100) / (1 + m[1] / 100) - 1) * 100) : null);
    return {
        corr: [pct(s.corr), pct(lg.corr)], beta: pct(lg.beta),
        rs_pct: { '24h': rs(d1), '7d': rs(d7) },
        btc_24h_pct: d1 ? pct(d1[1]) : null,
        residual_24h_pct: d1 ? pct(d1[0] - lg.beta * d1[1]) : null,
    };
}
function probeBlock(inp, probes) {
    return probes.map((pr) => {
        const ms = Object.prototype.hasOwnProperty.call(HORIZON_MS, pr.horizon) ? HORIZON_MS[pr.horizon] : 0;
        if (!ms || !Number.isFinite(pr.pct) || pr.pct === 0 || Math.abs(pr.pct) > 95) {
            return { ...pr, error: "pct is a non-zero percentage (negative = below), horizon one of '24h', '7d', '30d'" };
        }
        const daily = ms >= 7 * DAY ? grids(inp).find((g) => g.interval === '1d') : null;
        if (ms >= 7 * DAY && !daily) {
            return { ...pr, freq_pct: null, why: 'a week or a month is counted on daily closes, and the daily history did not arrive' };
        }
        for (const g of daily ? [daily] : grids(inp)) {
            if (stepOf(g) < INTERVAL_MS[inp.interval])
                continue;
            const r = probeFreq(g.t, g.c, pr.pct, ms / stepOf(g));
            if (!r || r.nEff < 10)
                continue;
            return { pct: pr.pct, horizon: pr.horizon, on: `${g.interval} closes`,
                freq_pct: pct(r.freq * 100), freq_recent_third_pct: pct(r.freqRecent * 100),
                days: [r.daysHit, r.daysTotal], n_eff: whole(r.nEff) };
        }
        return { ...pr, freq_pct: null, why: 'too little history for that horizon on this pair' };
    });
}
function priorBlock(daily) {
    if (!daily || daily.t.length < 8)
        return null;
    const n = daily.t.length;
    const week = (ms) => Math.floor((ms / DAY + 3) / 7);
    const last = week(daily.t[n - 1] + DAY);
    let hi = -Infinity;
    let lo = Infinity;
    for (let i = n - 1; i >= 0 && week(daily.t[i]) >= last - 1; i -= 1) {
        if (week(daily.t[i]) === last - 1) {
            hi = Math.max(hi, daily.h[i]);
            lo = Math.min(lo, daily.l[i]);
        }
    }
    return { prior_day: [sig(daily.l[n - 1]), sig(daily.h[n - 1])],
        prior_week: Number.isFinite(hi) ? [sig(lo), sig(hi)] : null };
}
function typicalAtrPct(g, atr14 = atr(g.h, g.l, g.c)) {
    const n = g.t.length;
    const ratios = new Float64Array(Math.max(0, Math.min(100, n - 15)));
    for (let k = 0; k < ratios.length; k += 1)
        ratios[k] = (atr14[n - 1 - k] / g.c[n - 1 - k]) * 100;
    return median(ratios);
}
const PIVOT_K = { '15m': 8, '1h': 6, '4h': 5, '1d': 3 };
const NODE_SPAN = { '15m': 2880, '1h': 720, '4h': 540, '1d': 365 };
const CONF_TOL_ATR = 0.3;
const CONF_MAX_ATR = 0.8;
const SWEEP_RECENT = 120;
const SUPPORTS_SHOWN = 8;
const LEVELS_FROM_MIN_SHARE = 0.2;
const SWING_K = { '15m': 24, '1h': 18, '4h': 8, '1d': 5 };
const SWING_SPAN = { '15m': 2880, '1h': 2160, '4h': 540, '1d': 365 };
const RESISTANCES_SHOWN = 4;
const day = (ms) => iso(ms).slice(0, 10);
const last = (x) => x[x.length - 1];
const WEEK = 7 * DAY;
const weekStart = (ms) => Math.floor((ms + 3 * DAY) / WEEK) * WEEK - 3 * DAY;
export function weeklySample(d, now) {
    if (d.interval !== '1d' || !d.t.length)
        return { closes: [], closedAt: null };
    const asOf = Math.max(d.t[d.t.length - 1] + DAY, now ?? 0);
    const currentWeek = weekStart(asOf);
    const weeks = new Map();
    for (let i = 0; i < d.t.length; i += 1) {
        const at = d.t[i];
        const start = weekStart(at);
        if (start >= currentWeek)
            continue;
        const had = weeks.get(start);
        const valid = Number.isFinite(at) && at % DAY === 0 && Number.isFinite(d.c[i]) && d.c[i] > 0;
        weeks.set(start, { days: (had?.days ?? 0) + 1, last: at, close: d.c[i],
            whole: valid && (had ? had.whole && at === had.last + DAY : at === start) });
    }
    let closes = [];
    let end = null;
    for (const [start, w] of weeks) {
        if (!w.whole || w.days !== 7 || w.last !== start + 6 * DAY) {
            closes = [];
            end = null;
            continue;
        }
        if (end !== start)
            closes = [];
        closes.push(w.close);
        end = start + WEEK;
    }
    return end === currentWeek ? { closes, closedAt: end } : { closes: [], closedAt: null };
}
export function weeklyCloses(d) {
    return weeklySample(d).closes;
}
function weeklyIndicators(daily, now) {
    const { closes, closedAt } = weeklySample(daily, now);
    return { closes, closedAt, sma40: sma(closes, 40) };
}
function weeklyReading(weekly) {
    const { closes, closedAt, sma40 } = weekly;
    const n = closes.length;
    const atWeek = (i) => {
        const close = closes[i];
        const average = sma40[i];
        return {
            sma40w: sig(average, 8),
            distance_pct: Number.isFinite(average) ? Number((100 * (close - average) / average).toFixed(10)) : null,
        };
    };
    return {
        complete_weeks: n,
        last_closed_at: closedAt === null ? null : iso(closedAt),
        last_close: sig(closes[n - 1], 8),
        ...atWeek(n - 1),
        previous: closedAt !== null && n >= 2 ? {
            closed_at: iso(closedAt - WEEK), close: sig(closes[n - 2], 8), ...atWeek(n - 2),
        } : null,
    };
}
function confluenceBlock(inp, price, from, thin, missing, weekly) {
    const p = inp.page;
    const daily = inp.daily ?? (inp.interval === '1d' ? p : null);
    const d = daily && daily.t.length >= 60 ? daily : null;
    if (!d && daily)
        missing.push(`daily levels: they need 60 daily candles, the pair has ${daily.t.length}`);
    const ref = d ?? p;
    const atrD = (typicalAtrPct(ref) / 100) * last(ref.c);
    if (!(atrD > 0)) {
        missing.push('levels: no typical range to measure them with');
        return null;
    }
    const refGrid = d ? '1d' : inp.interval;
    const sources = [];
    const majors = new Set();
    const seen = new Map();
    const swingPoints = (g, interval, span) => {
        const start = Math.max(0, g.t.length - span);
        for (const pv of pivots(g.h.subarray(start), g.l.subarray(start), SWING_K[interval])) {
            const at = g.t[start + pv.i];
            const key = `${pv.kind}|${pv.price}|${Math.floor(at / DAY)}`;
            const had = seen.get(key);
            if (had) {
                if (!had.label.split('+').includes(interval))
                    had.label = `${had.label}+${interval}`;
                continue;
            }
            const src = { price: pv.price, kind: 'swing', group: pv.kind, at, label: `${interval}` };
            seen.set(key, src);
            sources.push(src);
        }
    };
    if (d)
        swingPoints(d, '1d', SWING_SPAN['1d']);
    if (inp.interval !== '1d')
        swingPoints(p, inp.interval, SWING_SPAN[inp.interval]);
    if (d) {
        for (const leg of zigzag(d.h, d.l, (SWING_ATR_MULT * typicalAtrPct(d)) / 100))
            majors.add(d.t[leg.from]);
    }
    const out = d ? { atr_1d: sig(atrD, 4) } : { atr_typical: [sig(atrD, 4), refGrid] };
    if (d) {
        const avg = {};
        for (const [name, v] of [
            ['ema20', last(ema(d.c, 20))], ['ema50', last(ema(d.c, 50))], ['ema100', last(ema(d.c, 100))],
            ['ema200', last(ema(d.c, 200))], ['sma50', last(sma(d.c, 50))], ['sma100', last(sma(d.c, 100))],
            ['sma200', last(sma(d.c, 200))],
        ]) {
            avg[name] = Number.isFinite(v) ? sig(v) : null;
            if (Number.isFinite(v))
                sources.push({ price: v, kind: 'ma', label: `${name.toUpperCase()} 1d` });
        }
        const wk = weekly?.closes ?? [];
        for (const [name, count] of [['sma20w', 20], ['sma40w', 40], ['sma50w', 50]]) {
            const v = last(count === 40 && weekly ? weekly.sma40 : sma(wk, count));
            avg[name] = Number.isFinite(v) ? sig(v) : null;
            if (Number.isFinite(v))
                sources.push({ price: v, kind: 'ma', label: name.replace('sma', 'SMA ').replace('w', ' weeks') });
            else
                missing.push(`${name.toUpperCase()}: needs ${count} consecutive complete UTC weeks; ${wk.length} available`);
        }
        out.averages = avg;
        const st = supertrend(d.h, d.l, d.c, 10, 3);
        if (st)
            out.supertrend_1d = { line: sig(st.line), trend: st.up ? 'up' : 'down', price: price > st.line ? 'above' : 'below' };
        const legs = zigzag(d.h, d.l, (SWING_ATR_MULT * typicalAtrPct(d)) / 100);
        const leg = legs[legs.length - 1];
        if (leg) {
            let ext = leg.extreme;
            let extAt = d.t[leg.to];
            const later = [];
            for (let i = 0; i < p.t.length; i += 1)
                if (p.t[i] > d.t[leg.to])
                    later.push([p.t[i], p.h[i], p.l[i]]);
            for (const f of [p.forming, inp.daily?.forming])
                if (f)
                    later.push([f.t, f.h, f.l]);
            for (const [t, hi, lo] of later) {
                if (leg.dir === 'up' && hi > ext) {
                    ext = hi;
                    extAt = t;
                }
                if (leg.dir === 'down' && lo < ext) {
                    ext = lo;
                    extAt = t;
                }
            }
            const fibs = fibRetracements(leg.start, ext);
            out.fibonacci = { leg: [sig(leg.start), day(d.t[leg.from]), sig(ext), day(extAt)],
                levels: Object.fromEntries(fibs.map((f) => [String(f.ratio), sig(f.price)])) };
            for (const f of fibs)
                sources.push({ price: f.price, kind: 'fib', label: `Fib ${f.ratio}` });
        }
    }
    for (const r of roundNumbers(price))
        sources.push({ price: r, kind: 'round', label: 'round' });
    const nodeDays = d ? Math.min(365, d.t.length) : 0;
    const nodes = !thin && d ? volumeNodes(d.h, d.l, d.q, d.t.length - nodeDays, 48, 6) : [];
    const zonesFor = (lo, hi, zs) => {
        let best = -1;
        let bestOverlap = 0;
        zs.forEach((z, i) => {
            const o = Math.min(hi, z.high) - Math.max(lo, z.low);
            if (o >= 0 && (best === -1 || o > bestOverlap)) {
                best = i;
                bestOverlap = o;
            }
        });
        return best;
    };
    const zones = confluence(sources, CONF_TOL_ATR * atrD, CONF_MAX_ATR * atrD);
    const nodeOf = nodes.map(([lo, hi]) => zonesFor(lo, hi, zones));
    const shaped = zones.map((z, zi) => {
        const swings = z.sources.filter((s) => s.kind === 'swing');
        const others = z.sources.filter((s) => s.kind !== 'swing');
        const kinds = new Set(z.sources.map((s) => s.kind));
        const lowNode = nodes.filter((_, ni) => nodeOf[ni] === zi);
        const what = [];
        if (swings.length) {
            const lows = swings.filter((s) => s.group === 'low').length;
            const of = lows === swings.length ? 'lows' : lows === 0 ? 'highs' : 'highs and lows';
            const grids = [...new Set(swings.flatMap((s) => s.label.split('+')))].join('+');
            const at = Math.max(...swings.map((s) => s.at ?? 0));
            what.push(swings.length === 1
                ? `swing ${of.replace(/s$/, '')} ${sig(swings[0].price)} (${grids}, ${day(at)})`
                : `swing ${of} ×${swings.length} (${grids}, last ${day(at)})`);
        }
        for (const o of others)
            what.push(o.kind === 'round' ? `round ${sig(o.price)}` : `${o.label} ${sig(o.price)}`);
        for (const [lo, hi, share] of lowNode) {
            what.push(`volume node ${sig(lo, 4)}–${sig(hi, 4)} (${pct(share)}% of ${nodeDays >= 365 ? 'a year' : `${nodeDays} days`})`);
        }
        const fibN = others.some((o) => o.kind === 'fib') ? 1 : 0;
        const roundN = others.some((o) => o.kind === 'round') ? 1 : 0;
        const n = (swings.length ? 1 : 0) + others.filter((o) => o.kind === 'ma').length + fibN + roundN
            + (lowNode.length ? 1 : 0);
        const major = swings.some((s) => s.at !== undefined && majors.has(s.at));
        const keep = n >= 2 || swings.length >= 2 || major;
        const firstSwing = swings.length ? Math.min(...swings.map((s) => s.at ?? Infinity)) : null;
        let tests = null;
        if (d && firstSwing !== null && Number.isFinite(firstSwing)) {
            let i0 = 0;
            while (i0 < d.t.length && d.t[i0] < firstSwing)
                i0 += 1;
            const t = zoneTests({ low: z.low, high: z.high, members: [] }, d.h, d.l, d.c, i0 - PIVOT_K['1d'], price);
            tests = { held: t.held, broke: t.broke };
        }
        const side = z.high < price ? 'support' : z.low > price ? 'resistance' : 'inside';
        return { keep, side, low: z.low, high: z.high, kinds: kinds.size,
            row: { band: [sig(z.low), sig(z.high)], dist_pct: pct((((z.low + z.high) / 2) / price - 1) * 100),
                n, what, ...(tests ? tests : {}) } };
    }).filter((z) => z.keep);
    const under = shaped.filter((z) => z.side === 'support');
    const kept = under.filter((z) => z.low < from);
    out.supports = kept.slice().reverse().slice(0, SUPPORTS_SHOWN).map((z) => z.row);
    out.resistances = shaped.filter((z) => z.side === 'resistance').slice(0, RESISTANCES_SHOWN).map((z) => z.row);
    const inside = shaped.filter((z) => z.side === 'inside').map((z) => z.row);
    if (inside.length)
        out.at_price = inside;
    if (from !== price && kept.length === 0) {
        const left = under.length;
        out.supports_note = `no zone below ${sig(from)} in the candles read`
            + (left ? ` — ${left} between it and the price, left out by levels_below` : '');
    }
    return out;
}
function levelsBlock(inp, thin, missing, weekly) {
    const p = inp.page;
    const n = p.t.length;
    const daily = inp.daily ?? (inp.interval === '1d' ? p : null);
    const price = p.forming?.c ?? p.c[n - 1];
    const asked = inp.levelsFrom && inp.levelsFrom > 0 ? inp.levelsFrom : null;
    const refused = asked !== null && asked < LEVELS_FROM_MIN_SHARE * p.c[n - 1];
    const from = asked !== null && !refused ? asked : price;
    const out = {
        price: sig(price), ...(from !== price ? { supports_below: sig(from) } : {}),
        ...(refused ? { levels_below_refused: `${sig(asked)} is under ${LEVELS_FROM_MIN_SHARE * 100}% of the last `
                + `close ${sig(p.c[n - 1])}: levels_below is a PRICE, not a count — supports listed from the price now` } : {}),
        ...(priorBlock(daily) ?? {}),
    };
    if (daily && daily.t.length < 8)
        missing.push(`prior day/week: ${daily.t.length} daily candles`);
    const table = confluenceBlock(inp, price, from, thin, missing, weekly);
    if (table)
        Object.assign(out, table);
    const legs = zigzag(p.h, p.l, (SWING_ATR_MULT * typicalAtrPct(p)) / 100);
    const highs = [];
    const lows = [];
    for (const leg of legs.slice(0, -1)) {
        (leg.dir === 'up' ? highs : lows).push([leg.extreme, leg.to]);
    }
    const fmt = (x) => [sig(x[0]), iso(p.t[x[1]])];
    const cur = legs[legs.length - 1];
    let curExtreme = cur?.extreme;
    let curAt = cur ? p.t[cur.to] : undefined;
    const f = p.forming;
    if (cur && f) {
        if (cur.dir === 'up' && f.h > cur.extreme) {
            curExtreme = f.h;
            curAt = f.t;
        }
        if (cur.dir === 'down' && f.l < cur.extreme) {
            curExtreme = f.l;
            curAt = f.t;
        }
    }
    const lastHigh = highs[highs.length - 1]?.[0];
    const lastLow = lows[lows.length - 1]?.[0];
    const hs = highs.map((x) => x[0]);
    const ls = lows.map((x) => x[0]);
    let counted = false;
    if (cur && curExtreme !== undefined && cur.dir === 'up' && lastHigh !== undefined && curExtreme > lastHigh) {
        hs.push(curExtreme);
        counted = true;
    }
    if (cur && curExtreme !== undefined && cur.dir === 'down' && lastLow !== undefined && curExtreme < lastLow) {
        ls.push(curExtreme);
        counted = true;
    }
    if (cur && f && cur.dir === 'up' && lastLow !== undefined && f.l < lastLow) {
        ls.push(f.l);
        counted = true;
    }
    if (cur && f && cur.dir === 'down' && lastHigh !== undefined && f.h > lastHigh) {
        hs.push(f.h);
        counted = true;
    }
    out.swings = {
        highs: highs.slice(-3).map(fmt), lows: lows.slice(-3).map(fmt),
        structure: structureOf(hs, ls),
        ...(counted ? { with_leg_in_progress: true } : {}),
        ...(lastHigh !== undefined && lastLow !== undefined ? {
            price_now: price > lastHigh ? 'above the last swing high'
                : price < lastLow ? 'below the last swing low' : 'between the last swing low and high',
        } : {}),
        ...(cur && curExtreme !== undefined && curAt !== undefined
            ? { in_progress: { dir: cur.dir, from: fmt([cur.start, cur.from]), extreme: [sig(curExtreme), iso(curAt)] } }
            : {}),
    };
    const k = PIVOT_K[inp.interval];
    const piv = pivots(p.h, p.l, k);
    out.sweeps = sweeps(piv, p.h, p.l, p.c, k).filter((s) => s.at >= n - SWEEP_RECENT).slice(0, 3)
        .map((s) => ({ took: s.took, level: sig(s.level), set: iso(p.t[s.set]), at: iso(p.t[s.at]),
        through_pct: pct(s.depth_pct), closed_through_after: s.lost_after }));
    if (!thin) {
        const nodes = volumeNodes(p.h, p.l, p.q, Math.max(0, n - NODE_SPAN[inp.interval]));
        out.volume_nodes = nodes.map(([lo, hi, share]) => [sig(lo, 4), sig(hi, 4), pct(share)]);
    }
    return out;
}
export function digest(inp) {
    const p = inp.page;
    const n = p.t.length;
    const head = { symbol: inp.symbol, pair: inp.pair };
    if (n < MIN_CANDLES) {
        return { ...head, error: `only ${n} closed ${inp.interval} candles on ${inp.pair} — ${MIN_CANDLES} are needed` };
    }
    if (p.gaps / (n + p.gaps) > MAX_GAP_SHARE) {
        return { ...head, error: `${inp.pair} ${inp.interval}: ${p.gaps} candles are missing — too many to measure on` };
    }
    const want = inp.sections;
    const step = INTERVAL_MS[inp.interval];
    const close = p.c[n - 1];
    const notes = [];
    const notEvaluated = [];
    const atr14 = atr(p.h, p.l, p.c);
    const atrPct = (atr14[n - 1] / close) * 100;
    const qn = deseasonalize(p.t, p.q, step);
    const liquidity = want.has('liquidity');
    const tape = tapeOf(inp.tapeHours ?? inp.hourly ?? p);
    const thin = thinTape(tape);
    const q24 = sig(quote24h(inp.hourly ?? inp.tapeHours ?? (step <= 3_600_000 ? p : null)), 3);
    const shownTape = thin && tape && q24 !== null ? { ...tape, quote_24h: q24 } : tape;
    if (thin) {
        notEvaluated.push(`volume ratios (x, volume ranks, taker share): withheld on this thin pair — under ${THIN_TRADES_PER_HOUR} `
            + 'trades an hour one order doubles a candle. How much it trades is measured in `tape`, '
            + `${liquidity ? 'inside `liquidity` beside its order book' : "its order book in the 'liquidity' section"}`);
    }
    else if (tape?.why && !liquidity) {
        notEvaluated.push(`thin-pair check (under ${THIN_TRADES_PER_HOUR} trades an hour) on ${tape.on}, not whole hours: `
            + `${tape.trades_per_hour} an hour; ${tape.why}${step > 3_600_000 ? " — 'liquidity' reads them" : ''}`);
    }
    if (!Number.isFinite(p.tq[n - 1]))
        notEvaluated.push('taker-buy share: this venue does not publish it');
    const out = { ...head, close: sig(close) };
    if (want.has('chg')) {
        out.chg = Object.fromEntries(CHG[inp.interval].map(([k, ms]) => [k, moveAndRank(inp, ms)]));
    }
    if (want.has('trend')) {
        const e20 = ema(p.c, 20)[n - 1];
        const e50 = ema(p.c, 50)[n - 1];
        const s200 = sma(p.c, 200)[n - 1];
        out.trend = {
            vs_ema20_pct: pct((close / e20 - 1) * 100), vs_ema50_pct: pct((close / e50 - 1) * 100),
            vs_sma200_pct: pct((close / s200 - 1) * 100),
            ma_order: close > e20 && e20 > e50 && e50 > s200 ? 'up'
                : close < e20 && e20 < e50 && e50 < s200 ? 'down' : 'mixed',
            er20: pct(efficiencyRatio(p.c, 20)),
        };
    }
    if (thin && shownTape && !liquidity)
        out.tape = shownTape;
    if (want.has('volume') && !thin) {
        const day = Math.round(DAY / step);
        const days = day > 1 && n / day >= MIN_PLACEMENTS ? rollingMedian(qn, day) : null;
        const share = takerShare(p.q, p.tq, n - 20, n - 1);
        out.volume = {
            last_x: sig(qn[n - 1], 3),
            last_rank: whole(percentRank(sortedFinite(qn, n - 101, n - 1), qn[n - 1])),
            ...(days ? {
                day_x: sig(days[n - 1], 3),
                day_rank: whole(percentRank(placements(n, day, (e) => days[e]), days[n - 1])),
            } : {}),
            up_share20: sig(upShare(p.c, p.q, n - 20, n - 1), 3),
            ...(q24 !== null ? { quote_24h: q24 } : {}),
            ...(Number.isFinite(share) ? { taker_buy20: [sig(share, 3),
                    whole(percentRank(placements(n, 20, (e) => takerShare(p.q, p.tq, e - 19, e)), share))] } : {}),
        };
    }
    if (want.has('swing'))
        out.swing = swingBlock(inp, qn, typicalAtrPct(p, atr14), thin);
    if (want.has('breakout'))
        out.breakout = breakoutBlock(p, qn, atr14, thin);
    if (want.has('volatility')) {
        const [a, b] = RV_WINDOWS[inp.interval];
        const ann = Math.sqrt((365 * DAY) / step) * 100;
        const rv = (w) => { const v = realizedVol(p.c, Math.min(w, n - 1)); return v === null ? null : whole(v * ann); };
        out.volatility = { atr_pct: pct(atrPct), rv_ann_pct: [rv(a), rv(b)] };
    }
    if (want.has('vs_btc') && inp.symbol !== 'BTC') {
        const v = vsBtcBlock(inp);
        if (v)
            out.vs_btc = v;
        else
            notEvaluated.push('vs_btc: the BTC series did not arrive or does not line up');
    }
    if (want.has('momentum')) {
        const m = macd(p.c);
        let cross = null;
        for (let i = n - 1; i > 34; i -= 1) {
            if (m.hist[i] > 0 !== m.hist[i - 1] > 0) {
                cross = [m.hist[i] > 0 ? 'up' : 'down', n - 1 - i];
                break;
            }
        }
        out.momentum = { rsi14: pct(rsi(p.c)[n - 1]), macd_hist_atr: pct(m.hist[n - 1] / atr14[n - 1]),
            macd_cross: cross, bb_pctb: pct(bollingerPctB(p.c)) };
    }
    const daily = inp.daily ?? (inp.interval === '1d' ? p : null);
    const weekly = want.has('levels') && daily ? weeklyIndicators(daily, inp.now) : null;
    if (want.has('levels')) {
        out.levels = levelsBlock(inp, thin, notEvaluated, weekly);
        if (!daily)
            notEvaluated.push('levels: the daily history did not arrive — daily zones and the prior day/week are missing');
        if (weekly?.closes.length === 40) {
            notEvaluated.push(`Previous weekly SMA40: needs 41 consecutive complete UTC weeks; ${weekly.closes.length} available`);
        }
    }
    if (liquidity)
        out.liquidity = liquidityBlock(inp.book ?? null, inp.bookError ?? null, shownTape);
    if (want.has('history'))
        out.history = historyBlock(inp.longDaily ?? null);
    if (inp.probes?.length)
        out.probe = probeBlock(inp, inp.probes);
    if (p.forming) {
        out.forming = { price: sig(p.forming.c), chg_pct: pct((p.forming.c / close - 1) * 100),
            elapsed_pct: whole(Math.min(100, Math.max(0, ((inp.now - p.forming.t) / step) * 100))) };
    }
    if (inp.identity === 'mismatch') {
        notes.push(`${inp.pair} trades far from the aggregator's price for ${inp.symbol} — it may be a different coin with the same ticker`);
    }
    const data = {
        venue: inp.venue, interval: inp.interval, candles: n, last_closed: iso(p.t[n - 1] + step),
        ...(p.gaps ? { gaps: p.gaps } : {}), identity: inp.identity ?? 'unverified',
    };
    if (weekly)
        data.weekly = weeklyReading(weekly);
    out.data = data;
    if (notEvaluated.length)
        out.not_evaluated = notEvaluated;
    if (notes.length)
        out.notes = notes;
    return out;
}
export const HOW_TO_READ = 'x = multiple of the pair\'s typical volume for that UTC hour and '
    + 'weekday/weekend (1 = typical). rank = percentile among comparable windows of the same pair '
    + '(50 = ordinary; null = too few samples). Measurements of one venue. '
    + 'quote_24h = volume of the last 24 whole hours in the pair\'s quote currency.';
export const WEEKLY_HOW_TO_READ = 'data.weekly uses complete Monday–Sunday UTC weeks from one pair and venue. '
    + 'Each distance_pct compares that week\'s close to its own SMA40, before display rounding. '
    + 'Use both dated readings for consecutive-week rules; the previous SMA40 needs 41 consecutive weeks. '
    + 'Null means unavailable. Repeated readings of the same date do not add a week.';
