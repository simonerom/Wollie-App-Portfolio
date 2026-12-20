export const INTERVAL_MS = {
    '1m': 60_000, '5m': 300_000, '15m': 900_000, '1h': 3_600_000, '4h': 14_400_000, '1d': 86_400_000,
};
const COLS = ['t', 'o', 'h', 'l', 'c', 'v', 'q', 'n', 'tq'];
export function toSeries(rows, interval, now) {
    const step = INTERVAL_MS[interval];
    const byT = new Map();
    for (const r of rows)
        byT.set(r.t, r);
    const sorted = [...byT.values()].sort((a, b) => a.t - b.t);
    const closed = sorted.filter((r) => r.t + step <= now);
    const open = sorted.filter((r) => r.t + step > now);
    const s = emptySeries(interval, closed.length);
    closed.forEach((r, i) => { for (const k of COLS)
        s[k][i] = r[k]; });
    s.forming = open.length ? open[open.length - 1] : null;
    for (let i = 1; i < closed.length; i += 1) {
        const missing = Math.round((closed[i].t - closed[i - 1].t) / step) - 1;
        if (missing > 0)
            s.gaps += missing;
    }
    return s;
}
function emptySeries(interval, n) {
    const col = () => new Float64Array(n);
    return { interval, t: col(), o: col(), h: col(), l: col(), c: col(), v: col(), q: col(),
        n: col(), tq: col(), forming: null, gaps: 0 };
}
export function tail(s, count) {
    const from = Math.max(0, s.t.length - count);
    const out = { ...s };
    for (const k of COLS)
        out[k] = s[k].subarray(from);
    return out;
}
export function rowsOf(s) {
    const out = [];
    for (let i = 0; i < s.t.length; i += 1) {
        out.push({ t: s.t[i], o: s.o[i], h: s.h[i], l: s.l[i], c: s.c[i], v: s.v[i], q: s.q[i],
            n: s.n[i], tq: s.tq[i] });
    }
    return out;
}
export const bytesOf = (s) => s.t.length * COLS.length * 8;
