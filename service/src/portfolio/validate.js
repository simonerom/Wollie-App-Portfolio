import { nameToSymbol } from './known.js';
export const MAX_LEN = {
    thesis: 200,
    wrong_if: 200,
    size_rule: 200,
    reentry_rule: 200,
    note: 120,
    rules: 300,
    symbol: 15,
};
export const SYMBOL_BOX_MAX = 40;
export const MAX_HOLDINGS = 60;
export const NEWS_WAIT_MAX = 1440;
export const QUANTITY_MAX = 1e12;
export const LEVEL_MAX = 1e9;
export const CLOSES = ['4h', '1d'];
export const CURRENCIES = ['usd', 'eur', 'btc'];
export function readCur(v) {
    if (blank(v))
        return null;
    const s = String(v).trim().toLowerCase();
    return CURRENCIES.includes(s) ? s : null;
}
export function nextCur(cur) {
    return CURRENCIES[(CURRENCIES.indexOf(cur) + 1) % CURRENCIES.length];
}
export class PortfolioError extends Error {
    code;
    field;
    max;
    constructor(code, message, field, max) {
        super(message);
        this.code = code;
        this.field = field;
        this.max = max;
        this.name = 'PortfolioError';
    }
}
export function blank(v) {
    return v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
}
const NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
export function parseNumber(v, field) {
    if (typeof v === 'number') {
        if (Number.isFinite(v))
            return v;
        throw new PortfolioError('not_a_number', 'not a finite number', field);
    }
    if (typeof v !== 'string')
        throw new PortfolioError('not_a_number', 'not a number', field);
    let s = v.trim().replace(/[  ]/g, '');
    if (s.includes(',') && s.includes('.')) {
        const cut = Math.max(s.lastIndexOf(','), s.lastIndexOf('.'));
        s = `${s.slice(0, cut).replace(/[.,]/g, '')}.${s.slice(cut + 1)}`;
    }
    else if (s.includes(',')) {
        s = s.replace(/,/g, '.');
    }
    if (!NUMBER.test(s)) {
        throw new PortfolioError('not_a_number', 'not a number — write it without thousands separators', field);
    }
    const n = Number(s);
    if (!Number.isFinite(n))
        throw new PortfolioError('not_a_number', 'not a finite number', field);
    return n;
}
export function checkSymbol(v) {
    if (blank(v))
        throw new PortfolioError('symbol_empty', 'a coin needs its symbol', 'symbol');
    const typed = String(v);
    const named = nameToSymbol(typed);
    if (named)
        return named;
    const s = typed.trim().toUpperCase();
    if (!/^[A-Z0-9]{1,15}$/.test(s)) {
        throw new PortfolioError('bad_symbol', `a symbol is 1-${MAX_LEN.symbol} letters and digits, like BTC or SBUSDT`, 'symbol', MAX_LEN.symbol);
    }
    return s;
}
export function checkText(field, v) {
    if (blank(v))
        return null;
    const s = String(v).replace(/\s*[\r\n]+\s*/g, ' ').trim();
    const max = MAX_LEN[field];
    if (s.length > max)
        throw new PortfolioError('too_long', `${field} is longer than ${max} characters`, field, max);
    return s;
}
export function checkQuantity(v) {
    if (blank(v))
        throw new PortfolioError('quantity_required', 'the quantity is required: 0 if none is held', 'quantity');
    const n = parseNumber(v, 'quantity');
    if (n < 0)
        throw new PortfolioError('bad_quantity', 'a quantity cannot be negative', 'quantity');
    if (n > QUANTITY_MAX) {
        throw new PortfolioError('quantity_out_of_range', 'that quantity is beyond any holding — check the digits', 'quantity', QUANTITY_MAX);
    }
    return n;
}
export function checkLevel(v) {
    if (blank(v))
        return null;
    const n = parseNumber(v, 'level');
    if (n === 0)
        return null;
    if (n < 0)
        throw new PortfolioError('bad_level', 'a level is a price above zero', 'level');
    if (n > LEVEL_MAX)
        throw new PortfolioError('level_out_of_range', 'that level is beyond any price — check the digits', 'level', LEVEL_MAX);
    return n;
}
export function checkClose(v) {
    if (blank(v))
        return null;
    const s = String(v).trim().toLowerCase();
    if (CLOSES.includes(s))
        return s;
    throw new PortfolioError('bad_close', "the close is '4h' or '1d'", 'level_close');
}
export function checkMinutes(v) {
    if (blank(v))
        return null;
    const n = parseNumber(v, 'news_wait_min');
    if (!Number.isInteger(n))
        throw new PortfolioError('bad_minutes', 'the wait is a whole number of minutes', 'news_wait_min');
    if (n < 0 || n > NEWS_WAIT_MAX) {
        throw new PortfolioError('minutes_out_of_range', `the wait is from 0 to ${NEWS_WAIT_MAX} minutes`, 'news_wait_min', NEWS_WAIT_MAX);
    }
    return n;
}
export function checkApiKey(v) {
    const k = typeof v === 'string' ? v.trim() : '';
    if (!/^[A-Za-z0-9_-]{8,100}$/.test(k) || /^(?:0x)?[a-f0-9]{64}$/i.test(k)) {
        throw new PortfolioError('bad_key', 'a CoinGecko key is letters, digits and dashes, like CG-…', 'key');
    }
    return k;
}
export function keyTail(k) {
    return k ? `…${k.slice(-4)}` : null;
}
