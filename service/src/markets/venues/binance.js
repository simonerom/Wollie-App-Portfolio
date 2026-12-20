import { HttpError, get, num } from '../http.js';
const API = 'https://api.binance.com/api/v3';
export const MAX_ROWS = 1000;
export class NoSuchPair extends Error {
    pair;
    constructor(pair) {
        super(`no such pair: ${pair}`);
        this.pair = pair;
        this.name = 'NoSuchPair';
    }
}
const NAMES = {
    bitcoin: 'BTC', xbt: 'BTC', ethereum: 'ETH', ether: 'ETH', solana: 'SOL', ripple: 'XRP',
    cardano: 'ADA', dogecoin: 'DOGE', polkadot: 'DOT', litecoin: 'LTC', chainlink: 'LINK',
    avalanche: 'AVAX', 'avalanche-2': 'AVAX', iotex: 'IOTX', nillion: 'NIL', toncoin: 'TON',
    'the-open-network': 'TON', tron: 'TRX', cosmos: 'ATOM', uniswap: 'UNI', arbitrum: 'ARB',
    optimism: 'OP', binancecoin: 'BNB', polygon: 'POL', 'polygon-ecosystem-token': 'POL',
    walrus: 'WAL', 'walrus-2': 'WAL',
};
const QUOTES = ['USDT', 'USDC', 'FDUSD'];
export function ticker(symbol) {
    const raw = String(symbol ?? '').trim().slice(0, 40);
    const key = raw.toLowerCase();
    if (Object.prototype.hasOwnProperty.call(NAMES, key))
        return NAMES[key];
    const s = raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20);
    for (const q of QUOTES)
        if (s.length > q.length + 1 && s.endsWith(q))
            return s.slice(0, -q.length);
    return s;
}
export function pairsFor(base) {
    return QUOTES.filter((q) => q !== base).map((q) => `${base}${q}`);
}
export const LABEL = 'Binance spot';
function parseRow(k) {
    if (!Array.isArray(k) || k.length < 11)
        return null;
    const [t, o, h, l, c] = [num(k[0]), num(k[1]), num(k[2]), num(k[3]), num(k[4])];
    if (t === null || o === null || h === null || l === null || c === null)
        return null;
    return { t, o, h, l, c, v: num(k[5]) ?? NaN, q: num(k[7]) ?? NaN, n: num(k[8]) ?? NaN,
        tq: num(k[10]) ?? NaN };
}
export async function klines(pair, interval, opts, ctx = {}) {
    let got;
    try {
        got = await get(`${API}/klines`, {
            symbol: pair, interval, limit: Math.max(1, Math.min(MAX_ROWS, Math.floor(opts.limit))),
            startTime: opts.startTime, endTime: opts.endTime,
        }, ctx);
    }
    catch (e) {
        if (e instanceof HttpError && e.status === 400 && e.body.includes('-1121'))
            throw new NoSuchPair(pair);
        throw e;
    }
    const rows = [];
    for (const k of Array.isArray(got.data) ? got.data : []) {
        const row = parseRow(k);
        if (row)
            rows.push(row);
    }
    return { rows, serverNow: got.serverNow };
}
export async function depth(pair, limit, ctx = {}) {
    try {
        return await get(`${API}/depth`, { symbol: pair, limit: Math.max(1, Math.min(5000, Math.floor(limit))) }, ctx);
    }
    catch (e) {
        if (e instanceof HttpError && e.status === 400 && e.body.includes('-1121'))
            throw new NoSuchPair(pair);
        throw e;
    }
}
