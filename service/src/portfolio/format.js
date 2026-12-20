import { t } from './copy.js';
const MINUS = '−';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const markOf = (lang) => (lang === 'en' ? '.' : ',');
function group(int) {
    return int.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}
function dress(lang, digits, grouped = true) {
    const [i, f] = digits.split('.');
    const head = grouped ? group(i) : i;
    return f ? `${head}${markOf(lang)}${f}` : head;
}
export function digitsOf(v) {
    const s = String(v);
    const m = /^(\d+)(?:\.(\d+))?e([+-]\d+)$/.exec(s);
    if (!m)
        return s;
    const all = m[1] + (m[2] ?? '');
    const point = m[1].length + Number(m[3]);
    if (point <= 0)
        return `0.${'0'.repeat(-point)}${all}`;
    if (point >= all.length)
        return all + '0'.repeat(point - all.length);
    return `${all.slice(0, point)}.${all.slice(point)}`;
}
function fixed(v, decimals) {
    return v >= 1e21 ? digitsOf(Math.round(v)) : v.toFixed(decimals);
}
function significant4(a) {
    const mag = Math.floor(Math.log10(a));
    const d = Math.min(Math.max(3 - mag, 0), 100);
    const r = a.toFixed(d);
    return Number(r) >= 10 ** (mag + 1) && d > 0 ? a.toFixed(d - 1) : r;
}
function fiatDigits(a) {
    if (a === 0)
        return '0';
    if (Number(a.toFixed(2)) >= 1000)
        return fixed(a, 0);
    if (Number(a.toPrecision(4)) >= 1)
        return fixed(a, 2);
    return significant4(a);
}
function btcDigits(a) {
    if (a === 0)
        return '0';
    if (Number(a.toFixed(4)) >= 0.01)
        return fixed(a, 4);
    return significant4(a).replace(/(\.\d*[1-9])0+$/, '$1');
}
export function money(lang, v, cur) {
    if (!Number.isFinite(v))
        return '—';
    const digits = cur === 'btc' ? btcDigits(Math.abs(v)) : fiatDigits(Math.abs(v));
    const sign = v < 0 && Number(digits) !== 0 ? MINUS : '';
    const sym = cur === 'usd' ? '$' : cur === 'eur' ? '€' : '₿';
    return `${sign}${sym} ${dress(lang, digits)}`;
}
export function moneyChange(lang, v, cur) {
    if (!Number.isFinite(v))
        return '—';
    const a = Math.abs(v);
    let digits = cur === 'btc' ? btcDigits(a) : a < 1 ? a.toFixed(2) : fiatDigits(a);
    if (Number(digits) === 0)
        digits = '0';
    const sign = digits === '0' ? '' : v < 0 ? MINUS : '+';
    const sym = cur === 'usd' ? '$' : cur === 'eur' ? '€' : '₿';
    return `${sign}${sym} ${dress(lang, digits)}`;
}
export function qty(lang, v) {
    if (!Number.isFinite(v))
        return '—';
    const sign = v < 0 ? MINUS : '';
    return `${sign}${dress(lang, digitsOf(Number(Math.abs(v).toPrecision(12))))}`;
}
export function pct(lang, v, signed = false) {
    if (!Number.isFinite(v))
        return '—';
    const digits = Math.abs(v).toFixed(1);
    const zero = Number(digits) === 0;
    const sign = zero ? '' : v < 0 ? MINUS : signed ? '+' : '';
    const body = `${sign}${dress(lang, digits)}`;
    return lang === 'en' ? `${body}%` : `${body} %`;
}
export function plain(lang, v) {
    if (v === null || v === undefined || !Number.isFinite(v))
        return '';
    return `${v < 0 ? '-' : ''}${dress(lang, digitsOf(Math.abs(v)), false)}`;
}
export function dayBefore(day) {
    const [y, m, d] = day.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
}
export function date(lang, day, today) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
    if (!m)
        return day;
    const vars = { d: m[3], m: m[2], day: String(Number(m[3])), mon: MONTHS[Number(m[2]) - 1], y: m[1] };
    return t(lang, today && today.slice(0, 4) !== m[1] ? 'date.year' : 'date.short', vars);
}
export function stamp(lang, clock, iso) {
    const day = clock.dayOf(iso);
    const time = clock.timeOf(iso);
    const today = clock.today();
    if (day === today)
        return t(lang, 'stamp.today', { time });
    if (day === dayBefore(today))
        return t(lang, 'stamp.yesterday', { time });
    return t(lang, 'stamp.day', { date: date(lang, day, today), time });
}
export function millions(lang, v) {
    if (!Number.isFinite(v) || v < 0)
        return '—';
    if (v >= 1e6)
        return `${dress(lang, digitsOf(Number((v / 1e6).toPrecision(3))))} ${t(lang, 'num.million')}`;
    return dress(lang, digitsOf(Math.round(v)));
}
export function times(lang, v) {
    if (!Number.isFinite(v))
        return '—';
    const a = Math.abs(v);
    const digits = Number(a.toFixed(1)) < 10 ? a.toFixed(1) : a.toFixed(0);
    return `${v < 0 && Number(digits) !== 0 ? MINUS : ''}${dress(lang, digits)}×`;
}
export function pctFine(lang, v, signed = false) {
    if (!Number.isFinite(v))
        return '—';
    const digits = Math.abs(v).toFixed(4);
    const zero = Number(digits) === 0;
    const sign = zero ? '' : v < 0 ? MINUS : signed ? '+' : '';
    const body = `${sign}${dress(lang, digits)}`;
    return lang === 'en' ? `${body}%` : `${body} %`;
}
export function pctWhole(lang, v) {
    if (!Number.isFinite(v))
        return '—';
    const digits = Math.abs(v).toFixed(0);
    const body = `${v < 0 && Number(digits) !== 0 ? MINUS : ''}${dress(lang, digits)}`;
    return lang === 'en' ? `${body}%` : `${body} %`;
}
