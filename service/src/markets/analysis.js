const nan = (n) => new Float64Array(n).fill(NaN);
export function sortedFinite(x, from = 0, to = x.length) {
    const out = [];
    for (let i = Math.max(0, from); i < Math.min(x.length, to); i += 1) {
        if (Number.isFinite(x[i]))
            out.push(x[i]);
    }
    return out.sort((a, b) => a - b);
}
export function quantile(sorted, p) {
    if (!sorted.length)
        return NaN;
    const pos = Math.min(1, Math.max(0, p)) * (sorted.length - 1);
    const lo = Math.floor(pos);
    const hi = Math.min(sorted.length - 1, lo + 1);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}
export function median(x, from = 0, to = x.length) {
    return quantile(sortedFinite(x, from, to), 0.5);
}
export function percentRank(sorted, value) {
    if (!sorted.length || !Number.isFinite(value))
        return NaN;
    let lo = 0;
    let hi = sorted.length;
    while (lo < hi) {
        const m = (lo + hi) >> 1;
        if (sorted[m] < value)
            lo = m + 1;
        else
            hi = m;
    }
    let up = lo;
    while (up < sorted.length && sorted[up] === value)
        up += 1;
    return (100 * (lo + (up - lo) / 2)) / sorted.length;
}
export function sma(x, n) {
    const out = nan(x.length);
    let sum = 0;
    for (let i = 0; i < x.length; i += 1) {
        sum += x[i];
        if (i >= n)
            sum -= x[i - n];
        if (i >= n - 1)
            out[i] = sum / n;
    }
    return out;
}
function smoothed(x, n, a, start = 0) {
    const out = nan(x.length);
    if (x.length < start + n)
        return out;
    let seed = 0;
    for (let i = start; i < start + n; i += 1)
        seed += x[i];
    out[start + n - 1] = seed / n;
    for (let i = start + n; i < x.length; i += 1)
        out[i] = a * x[i] + (1 - a) * out[i - 1];
    return out;
}
export const ema = (x, n, start = 0) => smoothed(x, n, 2 / (n + 1), start);
export const wilder = (x, n, start = 0) => smoothed(x, n, 1 / n, start);
export function rsi(c, n = 14) {
    const up = new Float64Array(c.length);
    const dn = new Float64Array(c.length);
    for (let i = 1; i < c.length; i += 1) {
        const d = c[i] - c[i - 1];
        up[i] = d > 0 ? d : 0;
        dn[i] = d < 0 ? -d : 0;
    }
    const au = wilder(up, n, 1);
    const ad = wilder(dn, n, 1);
    const out = nan(c.length);
    for (let i = n; i < c.length; i += 1) {
        if (au[i] === 0 && ad[i] === 0)
            continue;
        out[i] = ad[i] === 0 ? 100 : 100 - 100 / (1 + au[i] / ad[i]);
    }
    return out;
}
export function trueRange(h, l, c) {
    const out = new Float64Array(h.length);
    for (let i = 0; i < h.length; i += 1) {
        out[i] = i === 0 ? h[i] - l[i]
            : Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1]));
    }
    return out;
}
export function atr(h, l, c, n = 14) {
    return wilder(trueRange(h, l, c), n, 1);
}
export function macd(c, fast = 12, slow = 26, sig = 9) {
    const ef = ema(c, fast);
    const es = ema(c, slow);
    const line = nan(c.length);
    for (let i = slow - 1; i < c.length; i += 1)
        line[i] = ef[i] - es[i];
    const signal = ema(line, sig, slow - 1);
    const hist = nan(c.length);
    for (let i = 0; i < c.length; i += 1)
        hist[i] = line[i] - signal[i];
    return { line, signal, hist };
}
export function bollingerPctB(c, n = 20, k = 2) {
    if (c.length < n)
        return null;
    let mean = 0;
    for (let i = c.length - n; i < c.length; i += 1)
        mean += c[i];
    mean /= n;
    let ss = 0;
    for (let i = c.length - n; i < c.length; i += 1)
        ss += (c[i] - mean) ** 2;
    const sd = Math.sqrt(ss / n);
    if (!(sd > 0))
        return null;
    return (c[c.length - 1] - (mean - k * sd)) / (2 * k * sd);
}
export function efficiencyRatio(c, n, at = c.length - 1) {
    if (at - n < 0)
        return null;
    let path = 0;
    for (let i = at - n + 1; i <= at; i += 1)
        path += Math.abs(c[i] - c[i - 1]);
    return path > 0 ? Math.abs(c[at] - c[at - n]) / path : null;
}
export function realizedVol(c, n) {
    if (c.length < n + 1)
        return null;
    let ss = 0;
    for (let i = c.length - n; i < c.length; i += 1) {
        if (!(c[i] > 0) || !(c[i - 1] > 0))
            return null;
        ss += Math.log(c[i] / c[i - 1]) ** 2;
    }
    return Math.sqrt(ss / n);
}
export function deseasonalize(t, q, stepMs, minSamples = 5) {
    const typical = seasonalMedians(t, q, stepMs, minSamples);
    const out = nan(q.length);
    for (let i = 0; i < q.length; i += 1) {
        const base = typical(t[i]);
        if (q[i] > 0 && base > 0)
            out[i] = q[i] / base;
    }
    return out;
}
export function seasonalMedians(t, q, stepMs, minSamples = 5) {
    const DAY = 86_400_000;
    const slots = stepMs >= DAY ? 1 : Math.round(DAY / Math.max(stepMs, 3_600_000));
    const slotOf = (ms) => (slots === 1 ? 0 : Math.floor((((ms % DAY) + DAY) % DAY) / (DAY / slots)));
    const weekend = (ms) => { const d = ((Math.floor(ms / DAY) % 7) + 7) % 7; return d === 2 || d === 3; };
    const fine = new Map();
    const coarse = new Map();
    const all = [];
    const push = (m, k, v) => {
        const a = m.get(k);
        if (a)
            a.push(v);
        else
            m.set(k, [v]);
    };
    for (let i = 0; i < q.length; i += 1) {
        if (!(q[i] > 0))
            continue;
        const s = slotOf(t[i]);
        push(fine, s * 2 + (weekend(t[i]) ? 1 : 0), q[i]);
        push(coarse, s, q[i]);
        all.push(q[i]);
    }
    const med = (a) => (a && a.length >= minSamples ? quantile(a.sort((x, y) => x - y), 0.5) : NaN);
    const fineMed = new Map([...fine].map(([k, a]) => [k, med(a)]));
    const coarseMed = new Map([...coarse].map(([k, a]) => [k, med(a)]));
    const globalMed = all.length ? quantile(all.sort((x, y) => x - y), 0.5) : NaN;
    return (openMs) => {
        const s = slotOf(openMs);
        let base = fineMed.get(s * 2 + (weekend(openMs) ? 1 : 0)) ?? NaN;
        if (!(base > 0))
            base = coarseMed.get(s) ?? NaN;
        return base > 0 ? base : globalMed;
    };
}
export function placements(n, len, stat) {
    const out = [];
    for (let end = len - 1; end < n; end += 1) {
        const v = stat(end);
        if (Number.isFinite(v))
            out.push(v);
    }
    return out.sort((a, b) => a - b);
}
export function rollingMedian(x, len) {
    const out = nan(x.length);
    const w = [];
    const at = (v) => {
        let lo = 0;
        let hi = w.length;
        while (lo < hi) {
            const m = (lo + hi) >> 1;
            if (w[m] < v)
                lo = m + 1;
            else
                hi = m;
        }
        return lo;
    };
    for (let i = 0; i < x.length; i += 1) {
        if (Number.isFinite(x[i]))
            w.splice(at(x[i]), 0, x[i]);
        if (i >= len && Number.isFinite(x[i - len]))
            w.splice(at(x[i - len]), 1);
        if (i >= len - 1 && w.length)
            out[i] = quantile(w, 0.5);
    }
    return out;
}
export function rollingTakerShare(q, tq, len) {
    const out = nan(q.length);
    let sq = 0;
    let st = 0;
    let bad = 0;
    let traded = 0;
    const ok = (i) => Number.isFinite(q[i]) && Number.isFinite(tq[i]);
    for (let i = 0; i < q.length; i += 1) {
        if (ok(i)) {
            sq += q[i];
            st += tq[i];
            if (q[i] > 0)
                traded += 1;
        }
        else
            bad += 1;
        if (i >= len) {
            const j = i - len;
            if (ok(j)) {
                sq -= q[j];
                st -= tq[j];
                if (q[j] > 0)
                    traded -= 1;
            }
            else
                bad -= 1;
        }
        if (i >= len - 1 && bad === 0 && traded > 0 && sq > 0)
            out[i] = Math.min(1, Math.max(0, st / sq));
    }
    return out;
}
export function takerShare(q, tq, from, to) {
    let sq = 0;
    let st = 0;
    for (let i = from; i <= to; i += 1) {
        if (!Number.isFinite(tq[i]) || !Number.isFinite(q[i]))
            return NaN;
        sq += q[i];
        st += tq[i];
    }
    return sq > 0 ? st / sq : NaN;
}
export function upShare(c, q, from, to) {
    let up = 0;
    let dn = 0;
    for (let i = Math.max(1, from); i <= to; i += 1) {
        if (!Number.isFinite(q[i]))
            continue;
        if (c[i] > c[i - 1])
            up += q[i];
        else if (c[i] < c[i - 1])
            dn += q[i];
    }
    return up + dn > 0 ? up / (up + dn) : NaN;
}
export function zigzag(h, l, threshold) {
    const n = h.length;
    if (n < 2 || !(threshold > 0))
        return [];
    const legs = [];
    let hi = 0;
    let lo = 0;
    let dir = null;
    let pivot = 0;
    for (let i = 1; i < n; i += 1) {
        if (dir === null) {
            if (h[i] > h[hi])
                hi = i;
            if (l[i] < l[lo])
                lo = i;
            if (h[i] >= l[lo] * (1 + threshold) && lo < i) {
                dir = 'up';
                pivot = lo;
                hi = i;
            }
            else if (l[i] <= h[hi] * (1 - threshold) && hi < i) {
                dir = 'down';
                pivot = hi;
                lo = i;
            }
            continue;
        }
        if (dir === 'up') {
            if (h[i] > h[hi])
                hi = i;
            if (l[i] <= h[hi] * (1 - threshold) && i > hi) {
                legs.push({ dir: 'up', from: pivot, to: hi, start: l[pivot], extreme: h[hi] });
                dir = 'down';
                pivot = hi;
                lo = i;
            }
        }
        else {
            if (l[i] < l[lo])
                lo = i;
            if (h[i] >= l[lo] * (1 + threshold) && i > lo) {
                legs.push({ dir: 'down', from: pivot, to: lo, start: h[pivot], extreme: l[lo] });
                dir = 'up';
                pivot = lo;
                hi = i;
            }
        }
    }
    if (dir === 'up')
        legs.push({ dir, from: pivot, to: hi, start: l[pivot], extreme: h[hi] });
    if (dir === 'down')
        legs.push({ dir, from: pivot, to: lo, start: h[pivot], extreme: l[lo] });
    return legs;
}
export function lastBreakout(h, l, c, scan = 100, lookback = 50, gap = 20) {
    const n = c.length;
    const levelAt = (i, side) => {
        let v = side === 'up' ? -Infinity : Infinity;
        for (let j = i - gap - lookback + 1; j <= i - gap; j += 1) {
            if (j < 0)
                return NaN;
            v = side === 'up' ? Math.max(v, h[j]) : Math.min(v, l[j]);
        }
        return v;
    };
    for (let i = n - 1; i >= Math.max(gap, n - scan); i -= 1) {
        for (const side of ['up', 'down']) {
            const level = levelAt(i, side);
            if (!Number.isFinite(level))
                continue;
            let through = side === 'up' ? c[i] > level : c[i] < level;
            for (let j = i - gap; through && j < i; j += 1) {
                if (side === 'up' ? c[j] > level : c[j] < level)
                    through = false;
            }
            if (!through)
                continue;
            let failedAt = null;
            let closesBack = 0;
            for (let j = i + 1; j < n; j += 1) {
                if (side === 'up' ? c[j] < level : c[j] > level) {
                    closesBack += 1;
                    failedAt ??= j;
                }
            }
            return { side, at: i, level, failedAt, closesBack };
        }
    }
    return null;
}
export function absMoves(c, len) {
    const out = [];
    for (let i = len; i < c.length; i += 1) {
        if (c[i - len] > 0)
            out.push(Math.abs(c[i] / c[i - len] - 1));
    }
    return out.sort((a, b) => a - b);
}
export function probe(t, c, pct, horizonCandles) {
    const n = c.length;
    const H = Math.max(1, Math.floor(horizonCandles));
    const starts = n - H;
    if (starts < 1 || !Number.isFinite(pct) || pct === 0)
        return null;
    const DAY = 86_400_000;
    const days = new Set();
    const daysHit = new Set();
    let hits = 0;
    let hitsRecent = 0;
    const recentFrom = Math.floor((starts * 2) / 3);
    for (let s = 0; s < starts; s += 1) {
        const target = c[s] * (1 + pct / 100);
        let hit = false;
        for (let j = s + 1; j <= s + H; j += 1) {
            if (pct < 0 ? c[j] <= target : c[j] >= target) {
                hit = true;
                break;
            }
        }
        const day = Math.floor(t[s] / DAY);
        days.add(day);
        if (hit) {
            hits += 1;
            daysHit.add(day);
            if (s >= recentFrom)
                hitsRecent += 1;
        }
    }
    return { freq: hits / starts, freqRecent: hitsRecent / Math.max(1, starts - recentFrom),
        starts, nEff: starts / H, daysHit: daysHit.size, daysTotal: days.size };
}
export function alignedReturns(ta, ca, tb, cb, stepMs) {
    const bIndex = new Map();
    for (let j = 0; j < tb.length; j += 1)
        bIndex.set(tb[j], j);
    const ra = [];
    const rb = [];
    for (let i = 1; i < ta.length; i += 1) {
        if (ta[i] - ta[i - 1] !== stepMs)
            continue;
        const j = bIndex.get(ta[i]);
        if (j === undefined || j === 0 || tb[j] - tb[j - 1] !== stepMs)
            continue;
        if (!(ca[i] > 0 && ca[i - 1] > 0 && cb[j] > 0 && cb[j - 1] > 0))
            continue;
        ra.push(Math.log(ca[i] / ca[i - 1]));
        rb.push(Math.log(cb[j] / cb[j - 1]));
    }
    return { ra, rb };
}
export function corrBeta(ra, rb, window) {
    const n = Math.min(window, ra.length);
    if (n < 30)
        return null;
    const a = ra.slice(-n);
    const b = rb.slice(-n);
    const ma = a.reduce((s, x) => s + x, 0) / n;
    const mb = b.reduce((s, x) => s + x, 0) / n;
    let sab = 0;
    let saa = 0;
    let sbb = 0;
    for (let i = 0; i < n; i += 1) {
        sab += (a[i] - ma) * (b[i] - mb);
        saa += (a[i] - ma) ** 2;
        sbb += (b[i] - mb) ** 2;
    }
    if (!(saa > 0) || !(sbb > 0))
        return null;
    return { corr: sab / Math.sqrt(saa * sbb), beta: sab / sbb };
}
export const sig = (x, digits = 5) => (x === null || x === undefined || !Number.isFinite(x) ? null : Number(x.toPrecision(digits)));
export const pct = (x) => (x === null || x === undefined || !Number.isFinite(x) ? null : Math.round(x * 100) / 100);
export const whole = (x) => (x === null || x === undefined || !Number.isFinite(x) ? null : Math.round(x));
