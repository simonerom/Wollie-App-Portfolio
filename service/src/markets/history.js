import { percentRank, quantile, whole } from './analysis.js';
const DAY = 86_400_000;
export const HISTORY_CLOSES = 3399;
export const LISTING_SKIP = 30;
const LOOKBACK = 7;
const BAND = 10;
export const HISTORY_HORIZONS = [7, 30];
export const MIN_EPISODES = 10;
const MIN_BASE = 30;
const Z95 = 1.959964;
export const HISTORY_HOW_TO_READ = 'history: past daily closes whose 7-day move and distance below the 7-day '
    + 'high ranked within 10 points of the last close\'s (`like` = the values that took in), as separate '
    + 'episodes (`n_eff`); `up_pct` = the share of them higher N days later, `med_pct`/`iqr_pct` their move — '
    + 'each beside the same over EVERY day (`base_*`, on `base_n_eff` separate windows). Walked forward on 6 '
    + 'pairs, 2019–2026, `up_pct` never predicted the move better than `base_up_pct` — not even where `up_ci` excluded it.';
export function episodesOf(times, values, horizonDays) {
    const out = [];
    let prev = -Infinity;
    for (let k = 0; k < times.length; k += 1) {
        if (times[k] - prev >= horizonDays * DAY)
            out.push(values[k]);
        prev = times[k];
    }
    return out;
}
export function measureHistory(d) {
    const n = d.t.length;
    const from = LISTING_SKIP;
    if (n - from < LOOKBACK + MIN_BASE + LOOKBACK) {
        return `only ${n} daily closes — the first ${LISTING_SKIP} are the listing's own, and too few are left`;
    }
    const day0 = Math.round(d.t[from] / DAY);
    const span = Math.round(d.t[n - 1] / DAY) - day0 + 1;
    const at = new Int32Array(span).fill(-1);
    for (let i = from; i < n; i += 1)
        at[Math.round(d.t[i] / DAY) - day0] = i;
    const idx = (k) => (k >= 0 && k < span ? at[k] : -1);
    const days = [];
    const move = [];
    const below = [];
    for (let i = from; i < n; i += 1) {
        const k = Math.round(d.t[i] / DAY) - day0;
        const j = idx(k - LOOKBACK);
        if (j < 0 || !(d.c[j] > 0) || !(d.c[i] > 0))
            continue;
        let hi = -Infinity;
        for (let m = k - LOOKBACK + 1; m <= k; m += 1) {
            const x = idx(m);
            if (x >= 0)
                hi = Math.max(hi, d.h[x]);
        }
        if (!(hi > 0))
            continue;
        days.push(i);
        move.push(d.c[i] / d.c[j] - 1);
        below.push(d.c[i] / hi - 1);
    }
    const last = days.length - 1;
    if (last < 0 || days[last] !== n - 1)
        return 'the last daily close has no close 7 days before it';
    const rankAll = (x) => { const s = [...x].sort((a, b) => a - b); return x.map((v) => percentRank(s, v)); };
    const rm = rankAll(move);
    const rb = rankAll(below);
    const band = (r) => { const lo = Math.min(100 - 2 * BAND, Math.max(0, r - BAND)); return [lo, lo + 2 * BAND]; };
    const [m0, m1] = band(rm[last]);
    const [b0, b1] = band(rb[last]);
    const inMove = (k) => rm[k] >= m0 && rm[k] <= m1;
    const inBelow = (k) => rb[k] >= b0 && rb[k] <= b1;
    const range = (x, inside) => {
        let lo = Infinity;
        let hi = -Infinity;
        for (let k = 0; k < x.length; k += 1)
            if (inside(k)) {
                lo = Math.min(lo, x[k]);
                hi = Math.max(hi, x[k]);
            }
        return [lo, hi];
    };
    const lastT = d.t[n - 1];
    const horizons = HISTORY_HORIZONS.map((H) => {
        const matched = [];
        const values = [];
        const base = [];
        let baseNEff = 0;
        let counted = -Infinity;
        for (let k = 0; k < last; k += 1) {
            const i = days[k];
            if (d.t[i] + H * DAY > lastT)
                break;
            const f = idx(Math.round(d.t[i] / DAY) - day0 + H);
            if (f < 0)
                continue;
            const r = Math.log(d.c[f] / d.c[i]);
            if (!Number.isFinite(r))
                continue;
            base.push(r);
            if (d.t[i] - counted >= H * DAY) {
                baseNEff += 1;
                counted = d.t[i];
            }
            if (inMove(k) && inBelow(k)) {
                matched.push(d.t[i]);
                values.push(r);
            }
        }
        return { days: H, matched, episodes: episodesOf(matched, values, H), base, baseNEff };
    });
    return {
        since: d.t[from], last: lastT,
        move: [move[last], rm[last]], below: [below[last], rb[last]],
        likeMove: range(move, inMove), likeBelow: range(below, inBelow),
        horizons,
    };
}
export function wilson(k, n) {
    const p = k / n;
    const z2 = Z95 * Z95;
    const centre = (p + z2 / (2 * n)) / (1 + z2 / n);
    const half = (Z95 * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / (1 + z2 / n);
    return [Math.max(0, centre - half), Math.min(1, centre + half)];
}
const share = (x) => x.filter((v) => v > 0).length / x.length;
const tenth = (x) => Math.round(x * 1000) / 10;
const quartiles = (x) => {
    const s = [...x].sort((a, b) => a - b);
    return [0.25, 0.5, 0.75].map((p) => whole((Math.exp(quantile(s, p)) - 1) * 100));
};
const date = (ms) => new Date(ms).toISOString().slice(0, 10);
function horizonBlock(h) {
    if (h.baseNEff < MIN_EPISODES) {
        return { why: `too little history for ${h.days} days: ${h.baseNEff} of the ${MIN_EPISODES} separate ${h.days}-day windows a base needs` };
    }
    const [bq1, bmed, bq3] = quartiles(h.base);
    const base = { base_n_eff: h.baseNEff, base_up_pct: whole(100 * share(h.base)), base_med_pct: bmed, base_iqr_pct: [bq1, bq3] };
    const n = h.episodes.length;
    if (n < MIN_EPISODES)
        return { n_eff: n, ...base, why: `fewer than ${MIN_EPISODES} separate episodes` };
    const up = h.episodes.filter((v) => v > 0).length;
    const [q1, med, q3] = quartiles(h.episodes);
    return { n_eff: n, up_pct: whole((100 * up) / n), up_ci: wilson(up, n).map((x) => whole(100 * x)),
        med_pct: med, iqr_pct: [q1, q3], ...base };
}
export function historyBlock(d) {
    if (!d)
        return { unavailable: 'the daily history did not arrive' };
    const m = measureHistory(d);
    if (typeof m === 'string')
        return { why: m };
    return {
        since: date(m.since),
        state: { move_7d: [tenth(m.move[0]), whole(m.move[1])], below_7d_high: [tenth(m.below[0]), whole(m.below[1])] },
        like: { move_7d: m.likeMove.map(tenth), below_7d_high: m.likeBelow.map(tenth) },
        ...Object.fromEntries(m.horizons.map((h) => [`${h.days}d`, horizonBlock(h)])),
    };
}
