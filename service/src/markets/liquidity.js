import { median, pct, quantile, sig, sortedFinite, whole } from './analysis.js';
import { INTERVAL_MS } from './candles.js';
import { num } from './http.js';
const HOUR = 3_600_000;
export const DEPTH_LIMIT = 1000;
export const ORDER_SIZES_USD = [10_000, 50_000];
export const QUIET_TRADES_PER_HOUR = 60;
export const DEPTH_BANDS_PCT = [1, 2];
const MIN_TAPE_HOURS = 24;
export const LIQUIDITY_HOW_TO_READ = 'liquidity: market_buy_pct / market_sell_pct = [average fill, last level '
    + 'reached], % from mid, for a market order of that many dollars walked through the book at `at`; '
    + '`at_least` = the levels read stop short; an order bigger than them gives `book_usd` (what they fill), '
    + '`unfilled_usd` (the rest: nothing rests against it there; the two add up to the order, a sell\'s valued at mid) '
    + 'and `avg_pct_at_least` = the average of what '
    + 'fills — a lower bound on the order\'s when that side is not `whole_side`. It measures how much money moves the price '
    + 'and how often anyone trades; it cannot say who quotes or trades, or whether anyone holds the price up — '
    + 'a thin book and a quiet tape look the same whether one firm keeps a market going or the market is simply small.';
const SCOPE = 'one venue, one snapshot; resting orders can be withdrawn at any moment';
export function parseDepth(data, limit, at) {
    const d = (data && typeof data === 'object' ? data : {});
    const side = (rows, desc) => {
        const list = Array.isArray(rows) ? rows : [];
        const levels = list
            .map((r) => (Array.isArray(r) ? [num(r[0]), num(r[1])] : [null, null]))
            .filter((r) => r[0] !== null && r[1] !== null && r[0] > 0 && r[1] > 0)
            .sort((a, b) => (desc ? b[0] - a[0] : a[0] - b[0]));
        return { levels, sent: list.length };
    };
    const bids = side(d.bids, true);
    const asks = side(d.asks, false);
    return { bids: bids.levels, asks: asks.levels, whole: [bids.sent < limit, asks.sent < limit], at };
}
function buy(asks, usd, mid) {
    let left = usd;
    let base = 0;
    let last = NaN;
    for (const [p, q] of asks) {
        const take = Math.min(left, p * q);
        base += take / p;
        left -= take;
        last = p;
        if (left <= usd * 1e-9) {
            left = 0;
            break;
        }
    }
    if (left > 0) {
        return { book_usd: whole(usd - left), unfilled_usd: whole(left), avg_pct_at_least: pct(((usd - left) / base / mid - 1) * 100) };
    }
    return [pct((usd / base / mid - 1) * 100), pct((last / mid - 1) * 100)];
}
function sell(bids, usd, mid) {
    const qty = usd / mid;
    let left = qty;
    let got = 0;
    let last = NaN;
    for (const [p, q] of bids) {
        const take = Math.min(left, q);
        got += take * p;
        left -= take;
        last = p;
        if (left <= qty * 1e-9) {
            left = 0;
            break;
        }
    }
    if (left > 0) {
        return { book_usd: whole((qty - left) * mid), unfilled_usd: whole(left * mid),
            avg_pct_at_least: pct((got / (qty - left) / mid - 1) * 100) };
    }
    return [pct((got / qty / mid - 1) * 100), pct((last / mid - 1) * 100)];
}
function within(levels, mid, band, bid, whole) {
    const edge = mid * (1 + (bid ? -band : band) / 100);
    let usd = 0;
    for (const [p, q] of levels) {
        if (bid ? p < edge : p > edge)
            break;
        usd += p * q;
    }
    const last = levels.length ? levels[levels.length - 1][0] : NaN;
    const reached = whole || (bid ? last <= edge : last >= edge);
    return reached ? sig(usd, 3) : { at_least: sig(usd, 3) };
}
const usdOf = (levels) => levels.reduce((s, [p, q]) => s + p * q, 0);
const iso = (ms) => `${new Date(ms).toISOString().slice(0, 19)}Z`;
const label = (usd) => `${usd / 1000}k`;
export function hourlyTrades(s) {
    const step = INTERVAL_MS[s.interval];
    if (step > HOUR)
        return [];
    const per = HOUR / step;
    const out = [];
    let hour = NaN;
    let sum = 0;
    let count = 0;
    let known = true;
    const flush = () => { if (count === per && known)
        out.push(sum); };
    for (let i = 0; i < s.t.length; i += 1) {
        const h = Math.floor(s.t[i] / HOUR);
        if (h !== hour) {
            flush();
            hour = h;
            sum = 0;
            count = 0;
            known = true;
        }
        if (Number.isFinite(s.n[i]))
            sum += s.n[i];
        else
            known = false;
        count += 1;
    }
    flush();
    return out;
}
export function tapeOf(s) {
    if (!s || !s.t.length)
        return null;
    const step = INTERVAL_MS[s.interval];
    const hours = sortedFinite(hourlyTrades(s));
    if (hours.length >= MIN_TAPE_HOURS) {
        const quiet = hours.filter((n) => n < QUIET_TRADES_PER_HOUR).length;
        return { trades_per_hour: whole(quantile(hours, 0.5)), quiet_hours_pct: pct((100 * quiet) / hours.length),
            quiet_below: QUIET_TRADES_PER_HOUR, on: `${hours.length} hours` };
    }
    const perHour = median(s.n) * (HOUR / step);
    if (!Number.isFinite(perHour))
        return null;
    return { trades_per_hour: whole(perHour), quiet_hours_pct: null, quiet_below: QUIET_TRADES_PER_HOUR,
        on: `${s.t.length} ${s.interval} candles`,
        why: step > HOUR ? 'quiet hours need 1h candles' : `quiet hours need ${MIN_TAPE_HOURS} whole hours` };
}
export function liquidityBlock(book, unavailable, tape) {
    const withTape = (o) => ({ ...o, ...(tape ? { tape } : {}), scope: SCOPE });
    if (!book)
        return withTape({ unavailable: unavailable ?? 'the order book was not read' });
    const out = { at: iso(book.at) };
    const bestBid = book.bids.length ? book.bids[0][0] : NaN;
    const bestAsk = book.asks.length ? book.asks[0][0] : NaN;
    const levels = [book.bids.length, book.asks.length];
    if (!(bestAsk > bestBid)) {
        const empty = !book.bids.length && !book.asks.length ? 'both sides of the book came back empty'
            : !book.bids.length ? 'the bid side of the book came back empty'
                : !book.asks.length ? 'the ask side of the book came back empty'
                    : 'the snapshot was crossed (best bid at or above best ask)';
        return withTape({ ...out, book: { levels }, not_evaluated: [`spread, depth and order costs: ${empty}`] });
    }
    const mid = (bestBid + bestAsk) / 2;
    const [wholeBid, wholeAsk] = book.whole;
    out.spread_bps = pct(((bestAsk - bestBid) / mid) * 1e4);
    out.depth_usd = Object.fromEntries(DEPTH_BANDS_PCT.map((b) => [`${b}pct`, [
            within(book.bids, mid, b, true, wholeBid), within(book.asks, mid, b, false, wholeAsk)
        ]]));
    out.market_buy_pct = Object.fromEntries(ORDER_SIZES_USD.map((s) => [label(s), buy(book.asks, s, mid)]));
    out.market_sell_pct = Object.fromEntries(ORDER_SIZES_USD.map((s) => [label(s), sell(book.bids, s, mid)]));
    const reach = (side) => pct((side[side.length - 1][0] / mid - 1) * 100);
    const whole_side = wholeBid && wholeAsk ? 'both' : wholeBid ? 'bid' : wholeAsk ? 'ask' : null;
    out.book = { levels, usd: [sig(usdOf(book.bids), 3), sig(usdOf(book.asks), 3)],
        reach_pct: [reach(book.bids), reach(book.asks)], ...(whole_side ? { whole_side } : {}) };
    return withTape(out);
}
