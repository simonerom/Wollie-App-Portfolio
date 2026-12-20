export function pivots(h, l, k) {
    const out = [];
    const n = Math.min(h.length, l.length);
    for (let i = k; i + k < n; i += 1) {
        let high = true;
        let low = true;
        for (let j = i - k; j <= i + k && (high || low); j += 1) {
            if (j === i)
                continue;
            if (j < i ? h[j] >= h[i] : h[j] > h[i])
                high = false;
            if (j < i ? l[j] <= l[i] : l[j] < l[i])
                low = false;
        }
        if (high)
            out.push({ i, price: h[i], kind: 'high' });
        if (low)
            out.push({ i, price: l[i], kind: 'low' });
    }
    return out;
}
export function clusterZones(piv, tol, maxWidth) {
    const sorted = [...piv].sort((a, b) => a.price - b.price || a.i - b.i);
    const out = [];
    for (const p of sorted) {
        const z = out[out.length - 1];
        if (z && p.price - z.high <= tol && p.price - z.low <= maxWidth) {
            z.high = Math.max(z.high, p.price);
            z.members.push(p);
        }
        else {
            out.push({ low: p.price, high: p.price, members: [p] });
        }
    }
    return out;
}
export function zoneTests(z, h, l, c, from, now) {
    const side = z.high < now ? 'support' : z.low > now ? 'resistance' : 'inside';
    const above = (i) => c[i] > z.high;
    const below = (i) => c[i] < z.low;
    let from_ = null;
    let inEpisode = false;
    let held = 0;
    let broke = 0;
    for (let i = Math.max(0, from); i < c.length; i += 1) {
        if (from_ === null) {
            if (above(i))
                from_ = 'above';
            else if (below(i))
                from_ = 'below';
            continue;
        }
        const reaches = from_ === 'above' ? l[i] <= z.high : h[i] >= z.low;
        if (!inEpisode && !reaches)
            continue;
        inEpisode = true;
        const through = from_ === 'above' ? below(i) : above(i);
        if (through) {
            broke += 1;
            inEpisode = false;
            from_ = from_ === 'above' ? 'below' : 'above';
        }
        else if (!reaches) {
            held += 1;
            inEpisode = false;
        }
    }
    return { side, held, broke };
}
export function sweeps(piv, h, l, c, k) {
    const out = [];
    const n = c.length;
    for (const p of piv) {
        for (let j = p.i + k + 1; j < n; j += 1) {
            if (p.kind === 'low') {
                if (c[j] < p.price)
                    break;
                if (l[j] < p.price) {
                    let lost = false;
                    for (let m = j + 1; m < n; m += 1)
                        if (c[m] < p.price) {
                            lost = true;
                            break;
                        }
                    out.push({ took: 'low', level: p.price, set: p.i, at: j,
                        depth_pct: (l[j] / p.price - 1) * 100, lost_after: lost });
                    break;
                }
            }
            else {
                if (c[j] > p.price)
                    break;
                if (h[j] > p.price) {
                    let lost = false;
                    for (let m = j + 1; m < n; m += 1)
                        if (c[m] > p.price) {
                            lost = true;
                            break;
                        }
                    out.push({ took: 'high', level: p.price, set: p.i, at: j,
                        depth_pct: (h[j] / p.price - 1) * 100, lost_after: lost });
                    break;
                }
            }
        }
    }
    return out.sort((a, b) => b.at - a.at);
}
export function volumeNodes(h, l, q, from, bins = 48, top = 3) {
    const n = Math.min(h.length, l.length, q.length);
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = Math.max(0, from); i < n; i += 1) {
        if (Number.isFinite(l[i]))
            lo = Math.min(lo, l[i]);
        if (Number.isFinite(h[i]))
            hi = Math.max(hi, h[i]);
    }
    if (!(hi > lo))
        return [];
    const width = (hi - lo) / bins;
    const vol = new Float64Array(bins);
    let total = 0;
    for (let i = Math.max(0, from); i < n; i += 1) {
        if (!Number.isFinite(q[i]) || !(q[i] > 0))
            continue;
        const a = Math.min(bins - 1, Math.max(0, Math.floor((l[i] - lo) / width)));
        const b = Math.min(bins - 1, Math.max(0, Math.floor((h[i] - lo) / width)));
        const each = q[i] / (b - a + 1);
        for (let k = a; k <= b; k += 1)
            vol[k] += each;
        total += q[i];
    }
    if (!(total > 0))
        return [];
    const peaks = [];
    for (let k = 0; k < bins; k += 1) {
        const left = k === 0 ? -Infinity : vol[k - 1];
        const right = k === bins - 1 ? -Infinity : vol[k + 1];
        if (vol[k] > left && vol[k] >= right)
            peaks.push(k);
    }
    return peaks.sort((a, b) => vol[b] - vol[a]).slice(0, top)
        .map((k) => [lo + k * width, lo + (k + 1) * width, (100 * vol[k]) / total]);
}
export function structureOf(highs, lows, tol = 0.001) {
    if (highs.length < 2 || lows.length < 2)
        return null;
    const word = (a, b, what) => {
        if (Math.abs(b - a) <= tol * Math.max(Math.abs(a), Math.abs(b)))
            return `equal ${what}`;
        return `${b > a ? 'higher' : 'lower'} ${what}`;
    };
    return `${word(highs[highs.length - 2], highs[highs.length - 1], 'highs')}, `
        + `${word(lows[lows.length - 2], lows[lows.length - 1], 'lows')}`;
}
export function confluence(sources, tol, maxWidth) {
    const sorted = sources.filter((s) => Number.isFinite(s.price) && s.price > 0)
        .sort((a, b) => a.price - b.price);
    const out = [];
    for (const s of sorted) {
        const z = out[out.length - 1];
        if (z && s.price - z.high <= tol && s.price - z.low <= maxWidth) {
            z.high = Math.max(z.high, s.price);
            z.sources.push(s);
        }
        else {
            out.push({ low: s.price, high: s.price, sources: [s] });
        }
    }
    return out;
}
export const FIB_RATIOS = [0.236, 0.382, 0.5, 0.618, 0.786];
export function fibRetracements(start, extreme) {
    return FIB_RATIOS.map((r) => ({ ratio: r, price: extreme - r * (extreme - start) }));
}
export function roundNumbers(price, lo = 0.5, hi = 1.5) {
    if (!(price > 0))
        return [];
    const step = 10 ** Math.floor(Math.log10(price)) / 2;
    const out = [];
    for (let v = Math.ceil((price * lo) / step) * step; v <= price * hi; v += step)
        out.push(Number(v.toPrecision(12)));
    return out;
}
export function supertrend(h, l, c, period = 10, mult = 3) {
    const n = c.length;
    if (n <= period + 1)
        return null;
    const tr = new Float64Array(n);
    for (let i = 0; i < n; i += 1) {
        tr[i] = i === 0 ? h[i] - l[i] : Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1]));
    }
    let atrv = 0;
    for (let i = 0; i < period; i += 1)
        atrv += tr[i];
    atrv /= period;
    let upper = NaN;
    let lower = NaN;
    let up = true;
    for (let i = period; i < n; i += 1) {
        atrv = (atrv * (period - 1) + tr[i]) / period;
        const mid = (h[i] + l[i]) / 2;
        const bu = mid + mult * atrv;
        const bl = mid - mult * atrv;
        const prevUpper = upper;
        const prevLower = lower;
        upper = Number.isNaN(prevUpper) || bu < prevUpper || c[i - 1] > prevUpper ? bu : prevUpper;
        lower = Number.isNaN(prevLower) || bl > prevLower || c[i - 1] < prevLower ? bl : prevLower;
        if (up && c[i] < lower)
            up = false;
        else if (!up && c[i] > upper)
            up = true;
    }
    return { line: up ? lower : upper, up };
}
