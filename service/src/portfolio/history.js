export const RANGES = ['24h', '7d', '30d', '90d', '180d', '1y', 'all'];
export const LEGACY_RANGES = ['24h', '7d', '30d', '1y'];
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
export const SPAN_MS = {
    '24h': DAY, '7d': 7 * DAY, '30d': 30 * DAY, '90d': 90 * DAY, '180d': 180 * DAY, '1y': 365 * DAY,
};
export const BUCKET_MS = { '24h': 2 * HOUR, '7d': 12 * HOUR, '30d': 2 * DAY, '1y': 28 * DAY };
export const MAX_POINTS = 16;
export const HERO_BUCKET_MS = {
    '24h': HOUR, '7d': 3 * HOUR, '30d': 12 * HOUR, '90d': 2 * DAY, '180d': 3 * DAY, '1y': 7 * DAY,
};
export const HERO_MAX_POINTS = 60;
const ALL_LADDER = [HOUR, 3 * HOUR, 6 * HOUR, 12 * HOUR, DAY, 2 * DAY, 3 * DAY, 7 * DAY, 14 * DAY, 28 * DAY];
export function bridged(snaps) {
    const done = snaps.filter((s) => s.complete).sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
    if (!done.length)
        return { snaps: [], since: null };
    const out = [done[0]];
    let off = [0, 0, 0];
    let newer = done[0];
    const parts = (b) => new Set(b.split(',').filter(Boolean));
    for (const s of done.slice(1)) {
        if ((s.basis ?? null) !== (newer.basis ?? null)) {
            if (s.basis == null || newer.basis == null)
                return { snaps: out, since: out[out.length - 1].at };
            const was = parts(s.basis);
            const is = parts(newer.basis);
            const step = [0, 0, 0];
            const move = (p, sign) => {
                for (let i = 0; i < 3; i += 1) {
                    const v = p[i];
                    step[i] = step[i] === null || v === null ? null : step[i] + sign * v;
                }
            };
            let known = true;
            for (const p of is)
                if (!was.has(p)) {
                    const v = newer.parts?.[p];
                    if (!v) {
                        known = false;
                        break;
                    }
                    move(v, 1);
                }
            for (const p of was)
                if (known && !is.has(p)) {
                    const v = s.parts?.[p];
                    if (!v) {
                        known = false;
                        break;
                    }
                    move(v, -1);
                }
            if (!known)
                return { snaps: out, since: out[out.length - 1].at };
            off = off.map((o, i) => (o === null || step[i] === null ? null : o + step[i]));
        }
        const shift = (v, i) => (v === null || off[i] === null ? null : v + off[i]);
        out.push({ ...s, usd: shift(s.usd, 0), eur: shift(s.eur, 1), btc: shift(s.btc, 2), basis: done[0].basis });
        newer = s;
    }
    return { snaps: out, since: null };
}
export function readRange(v) {
    return typeof v === 'string' && RANGES.includes(v) ? v : null;
}
function bucketed(snaps, cur, now, from, size, max) {
    const last = new Map();
    for (const s of bridged(snaps).snaps) {
        const v = s[cur];
        const at = Date.parse(s.at);
        if (v === null || !Number.isFinite(v) || !Number.isFinite(at) || at < from || at > now)
            continue;
        const k = Math.floor(at / size);
        const seen = last.get(k);
        if (seen === undefined || at >= seen.at)
            last.set(k, { at, v });
    }
    return [...last.values()].sort((a, b) => a.at - b.at).slice(-max);
}
export function seriesFor(snaps, range, cur, now) {
    return bucketed(snaps, cur, now, now - SPAN_MS[range], BUCKET_MS[range], MAX_POINTS);
}
export function firstComplete(snaps) {
    let first = null;
    for (const s of bridged(snaps).snaps) {
        const at = Date.parse(s.at);
        if (Number.isFinite(at) && (first === null || at < first))
            first = at;
    }
    return first;
}
export function allBucketMs(first, now) {
    for (const size of ALL_LADDER)
        if (Math.floor(now / size) - Math.floor(first / size) + 1 <= HERO_MAX_POINTS)
            return size;
    let size = ALL_LADDER[ALL_LADDER.length - 1];
    while (Math.floor(now / size) - Math.floor(first / size) + 1 > HERO_MAX_POINTS)
        size *= 2;
    return size;
}
export function heroSeries(snaps, range, cur, now) {
    if (range === 'all') {
        const first = firstComplete(snaps);
        if (first === null)
            return [];
        return bucketed(snaps, cur, now, first, allBucketMs(first, now), HERO_MAX_POINTS);
    }
    return bucketed(snaps, cur, now, now - SPAN_MS[range], HERO_BUCKET_MS[range], HERO_MAX_POINTS);
}
export function enabledRanges(snaps, now) {
    const first = firstComplete(snaps);
    if (first === null)
        return new Set();
    return new Set(RANGES.filter((r) => r === '24h' || r === 'all' || first <= now - SPAN_MS[r]));
}
export function latestBasis(snaps) {
    let best = null;
    for (const s of snaps)
        if (s.complete && (best === null || s.at > best.at))
            best = s;
    return best?.basis ?? null;
}
export function basisSince(snaps) {
    return bridged(snaps).since;
}
export function defaultRange(snaps, cur, now) {
    for (const r of LEGACY_RANGES)
        if (seriesFor(snaps, r, cur, now).length >= 2)
            return r;
    return '24h';
}
export function heroRange(snaps, asked, cur, now) {
    const on = enabledRanges(snaps, now);
    const count = (r) => (on.has(r) ? heroSeries(snaps, r, cur, now).length : 0);
    if (asked !== null && count(asked) > 0)
        return asked;
    return RANGES.find((r) => count(r) >= 2) ?? RANGES.find((r) => count(r) > 0) ?? '24h';
}
export function plotRange(lo, hi) {
    if (!(hi > lo)) {
        const pad = Math.max(Math.abs(lo) * 0.005, 1e-9);
        return [lo - pad, lo + pad];
    }
    const pad = (hi - lo) * 0.18;
    return [lo - pad, hi + pad];
}
export function sparseIndices(n, max = 5) {
    if (n <= 0)
        return [];
    if (n <= max)
        return Array.from({ length: n }, (_, i) => i);
    const out = new Set();
    for (let k = 0; k < max; k += 1)
        out.add(Math.round((k * (n - 1)) / (max - 1)));
    return [...out].sort((a, b) => a - b);
}
export const unit = (v, lo, hi) => {
    const y = hi > lo ? (v - lo) / (hi - lo) : 0.5;
    return Number.isFinite(y) ? Math.min(1, Math.max(0, y)) : 0.5;
};
