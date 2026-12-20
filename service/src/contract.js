export const MODULE_UI = 5;
export const UI_PARAM = 'ui';
export function withUi(params = {}) {
    return { ...params, [UI_PARAM]: String(MODULE_UI) };
}
export function readUi(v) {
    const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d{1,4}$/.test(v.trim()) ? Number(v) : NaN;
    return Number.isInteger(n) && n >= 0 ? n : null;
}
export const HERO_UI = 5;
export function isGlyph(icon) {
    return !!icon && !/^[\x20-\x7e]{2,}$/.test(icon);
}
export function comboMatches(options, typed) {
    const needle = (typed || '').trim().toLowerCase().replace(/^@/, '');
    if (!needle)
        return options;
    const hits = options.filter((o) => o.value.toLowerCase().includes(needle)
        || o.label.toLowerCase().includes(needle));
    if (hits.length === 1 && hits[0].value.toLowerCase() === needle)
        return [];
    return hits;
}
export const REFRESH_PARAM = 'refresh';
