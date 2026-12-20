import { identityOf } from '../markets/coin.js';
import { t } from './copy.js';
import { millions, pct, pctFine, pctWhole, qty, stamp, times } from './format.js';
const slashed = (pair, base) => (pair.startsWith(base) && pair.length > base.length ? `${base}/${pair.slice(base.length)}` : pair);
export function marketBlocks(lang, clock, symbol, m, priceUsd, priceOld = false) {
    const line = (key, vars = {}) => [{ type: 'text', tone: 'muted', body: t(lang, key, vars) }];
    const s = m.spot;
    switch (s.kind) {
        case 'unlisted': return line('market.unlisted', { symbol });
        case 'halted': return line('market.halted', { pair: slashed(s.pair, symbol) });
        case 'short': return line('market.short', { pair: slashed(s.pair, symbol) });
        case 'gappy': return line('market.gappy', { pair: slashed(s.pair, symbol), missing: qty(lang, s.missing) });
        case 'failed': return line(s.why === 'refused' ? 'market.refused' : s.why === 'limited' ? 'market.limited' : 'market.failed');
        case 'pending': return line('market.pending');
        default: break;
    }
    const pair = `${s.base}/${s.quote}`;
    const identity = identityOf(s.price, priceUsd);
    if (identity === 'mismatch')
        return priceOld ? [] : line('market.mismatch', { pair, symbol });
    if (identity !== 'ok')
        return [];
    const p = m.perp.kind === 'ok' ? m.perp : null;
    let ranked = false;
    let oiRanked = false;
    const rank = (r) => {
        if (r === null)
            return null;
        ranked = true;
        return t(lang, 'market.rank', { rank: String(r) });
    };
    const caption = (parts) => parts.filter((x) => !!x).join(' · ');
    const items = [];
    if (s.thin && s.tradesPerHour !== null) {
        items.push({
            label: t(lang, 'market.trades'), value: qty(lang, s.tradesPerHour),
            ...(s.quietPct !== null && s.quietBelow !== null && s.tapeDays !== null
                ? { caption: t(lang, 'market.trades.caption', {
                        days: qty(lang, s.tapeDays), pct: pct(lang, s.quietPct), n: qty(lang, s.quietBelow)
                    }) } : {}),
        });
    }
    if (s.quote24h !== null) {
        items.push({
            label: t(lang, 'market.volume'), value: millions(lang, s.quote24h), unit: s.quote,
            caption: caption([
                t(lang, 'market.last_24h'),
                !s.thin && s.usualX !== null ? t(lang, 'market.usual', { x: times(lang, s.usualX) }) : null,
                !s.thin ? rank(s.usualRank) : null,
            ]),
        });
    }
    if (!s.thin && s.takerSpot !== null) {
        items.push({
            label: t(lang, 'market.taker'), value: pct(lang, s.takerSpot * 100),
            caption: caption([
                t(lang, 'market.taker.spot'),
                rank(s.takerSpotRank),
                p && p.takerPerp !== null ? t(lang, 'market.taker.perp', { pct: pct(lang, p.takerPerp * 100) }) : null,
            ]),
        });
    }
    if (p && p.oiPct !== null) {
        const r = rank(p.oiRank);
        if (r !== null)
            oiRanked = true;
        items.push({ label: t(lang, 'market.oi'), value: pct(lang, p.oiPct, true),
            caption: caption([t(lang, 'market.oi.caption'), r]) });
    }
    if (p && p.fundingPct8h !== null) {
        items.push({
            label: t(lang, 'market.funding'), value: pctFine(lang, p.fundingPct8h, true),
            caption: caption([
                p.fundingElapsedPct !== null
                    ? t(lang, 'market.funding.period', { pct: pctWhole(lang, p.fundingElapsedPct), h: qty(lang, p.fundingPeriodH ?? 8) })
                    : t(lang, 'market.funding.per8h'),
                p.neutralPct8h !== null ? t(lang, 'market.funding.base', { pct: pctFine(lang, p.neutralPct8h) }) : null,
                rank(p.fundingRank),
            ]),
        });
    }
    if (!items.length)
        return [];
    const perp = m.perp.kind === 'ok' ? t(lang, 'market.perp', { contract: m.perp.contract })
        : m.perp.kind === 'none' ? t(lang, 'market.perp_none')
            : m.perp.kind === 'pending' ? t(lang, 'market.perp_pending') : t(lang, 'market.perp_failed');
    const summary = summaryLines(lang, s, p);
    const blocks = [
        { type: 'section', title: t(lang, 'section.market'),
            blurb: t(lang, 'market.blurb', { pair, perp, stamp: stamp(lang, clock, new Date(s.readAt).toISOString()) }) },
        ...(summary.length ? [{ type: 'text', body: summary.join('\n') }] : []),
        { type: 'stat', items },
    ];
    const notes = [
        ...(s.thin ? [t(lang, 'market.thin', { n: qty(lang, s.thinBelow) })] : []),
        ...(ranked ? [oiRanked ? `${t(lang, 'market.ranks')} ${t(lang, 'market.ranks.oi')}` : t(lang, 'market.ranks')] : []),
    ];
    if (notes.length)
        blocks.push({ type: 'text', tone: 'muted', body: notes.join('\n') });
    return blocks;
}
export const FLAT_PRICE_PCT = 1;
export const FLAT_OI_PCT = 2;
export function summaryLines(lang, s, p) {
    const out = [];
    if (p && p.oiPct !== null && s.chg24h !== null) {
        const up = s.chg24h >= FLAT_PRICE_PCT, down = s.chg24h <= -FLAT_PRICE_PCT;
        const grow = p.oiPct >= FLAT_OI_PCT, shrink = p.oiPct <= -FLAT_OI_PCT;
        const key = up && grow ? 'new_up' : down && grow ? 'new_down' : up && shrink ? 'close_up'
            : down && shrink ? 'close_down' : grow ? 'oi_up' : shrink ? 'oi_down' : up || down ? 'price_only' : 'flat';
        out.push(t(lang, 'market.sum.positions', {
            what: t(lang, `market.sum.pos.${key}`), price: pct(lang, s.chg24h, true), oi: pct(lang, p.oiPct, true),
        }));
    }
    const ranks = [];
    if (!s.thin && s.usualRank !== null)
        ranks.push({ key: 'volume', r: s.usualRank, twoSided: true });
    if (!s.thin && s.takerSpotRank !== null)
        ranks.push({ key: 'taker', r: s.takerSpotRank, twoSided: true });
    if (p && p.oiRank !== null)
        ranks.push({ key: 'oi', r: p.oiRank, twoSided: false });
    if (p && p.fundingRank !== null)
        ranks.push({ key: 'funding', r: p.fundingRank, twoSided: true });
    if (ranks.length) {
        const far = (x) => (x.twoSided ? Math.max(x.r, 100 - x.r) : x.r);
        const top = ranks.reduce((a, b) => (far(b) > far(a) ? b : a));
        const rare = top.twoSided ? (top.r >= 97 || top.r <= 3) : top.r >= 97;
        const odd = top.twoSided ? (top.r >= 90 || top.r <= 10) : top.r >= 90;
        if (!odd) {
            const rs = ranks.map((x) => x.r);
            out.push(t(lang, 'market.sum.day.ordinary', { lo: String(Math.min(...rs)), hi: String(Math.max(...rs)) }));
        }
        else {
            const side = !top.twoSided ? 'wide' : top.r >= 50 ? 'high' : 'low';
            out.push(t(lang, rare ? 'market.sum.day.rare' : 'market.sum.day.odd', {
                what: t(lang, `market.sum.m.${top.key}`), rank: String(top.r), side: t(lang, `market.sum.side.${side}`),
            }));
        }
    }
    if (s.maOrder !== null && s.vsSma200Pct !== null) {
        out.push(t(lang, `market.sum.trend.${s.maOrder}`, { d: pct(lang, s.vsSma200Pct, true) }));
    }
    return out;
}
