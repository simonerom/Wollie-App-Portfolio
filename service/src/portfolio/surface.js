import { t } from './copy.js';
import { COMMON_SYMBOLS, KNOWN } from './known.js';
import { MAX_LEN, SYMBOL_BOX_MAX } from './validate.js';
const CAP = 'manage_portfolio';
export const PORTFOLIO_ICON = '\u{1F4BC}';
export function portfolioFields(lang) {
    const skip = t(lang, 'hint.skip');
    const asked = (f) => ({ ...f, hint: f.hint ? `${f.hint} — ${skip}` : skip });
    const question = (id) => ({
        id, kind: 'text', label: t(lang, `q.${id}`), hint: t(lang, `q.${id}.hint`), max_len: MAX_LEN[id],
    });
    const quantity = (hint) => ({
        id: 'quantity', kind: 'number', label: t(lang, 'field.quantity'), hint: t(lang, hint),
    });
    const level = { id: 'level', kind: 'number', label: t(lang, 'q.level'), hint: t(lang, 'q.level.hint') };
    const wait = {
        id: 'news_wait_min', kind: 'number', label: t(lang, 'q.news_wait_min'), hint: t(lang, 'q.news_wait_min.hint'),
    };
    return {
        symbol: {
            id: 'symbol', kind: 'combo', label: t(lang, 'field.symbol'), max_len: SYMBOL_BOX_MAX,
            hint: t(lang, 'field.symbol.hint'),
            options: COMMON_SYMBOLS.map((s) => {
                const name = KNOWN[s]?.name;
                return [s, name ? `${s} · ${name}` : s];
            }),
        },
        quantityAdd: quantity('field.quantity.hint_add'),
        quantityTotal: quantity('field.quantity.hint_total'),
        note: { id: 'note', kind: 'text', label: t(lang, 'field.note'), hint: t(lang, 'field.note.hint'), max_len: MAX_LEN.note },
        thesis: question('thesis'),
        wrongIf: question('wrong_if'),
        level,
        levelClose: {
            id: 'level_close', kind: 'select', label: t(lang, 'q.level_close'),
            options: [['4h', t(lang, 'close.4h')], ['1d', t(lang, 'close.1d')]],
        },
        sizeRule: question('size_rule'),
        reentryRule: question('reentry_rule'),
        thesisStep: asked(question('thesis')),
        wrongIfStep: asked(question('wrong_if')),
        levelStep: asked(level),
        sizeRuleStep: asked(question('size_rule')),
        reentryRuleStep: asked(question('reentry_rule')),
        waitStep: asked(wait),
        waitRule: {
            id: 'news_wait_min', kind: 'number', label: t(lang, 'field.news_wait_min'),
            hint: t(lang, 'field.news_wait_min.hint'),
        },
        rules: { id: 'rules', kind: 'text', label: t(lang, 'field.rules'), hint: t(lang, 'field.rules.hint'), max_len: MAX_LEN.rules },
        blockscout: { id: 'api_key', kind: 'text', label: 'Blockscout API key', hint: t(lang, 'bs.hint'), max_len: 192, required: true },
        apiKey: { id: 'key', kind: 'text', label: t(lang, 'field.key'), hint: t(lang, 'field.key.hint'), max_len: 100 },
        label: { id: 'label', kind: 'text', label: t(lang, 'field.label'), hint: t(lang, 'field.label.hint'), max_len: 40 },
        address: { id: 'address', kind: 'text', label: t(lang, 'field.address'), hint: t(lang, 'field.address.hint'), max_len: 130 },
        chain: {
            id: 'chain', kind: 'select', label: t(lang, 'field.chain'),
            options: [['auto', t(lang, 'chain.auto')], ['btc', 'Bitcoin'], ['eth', t(lang, 'chain.eth')], ['sui', 'Sui'],
                ['sol', 'Solana'], ['iotex', 'IoTeX'], ['polygon', 'Polygon'], ['bsc', 'BNB Chain'], ['base', 'Base'],
                ['arb', 'Arbitrum'], ['op', 'Optimism']],
        },
        amount: { id: 'amount', kind: 'number', label: t(lang, 'field.amount'), hint: t(lang, 'field.amount.hint') },
    };
}
export function portfolioSurface(lang, blockscout = false) {
    const f = portfolioFields(lang);
    const plan = [f.thesis, f.wrongIf, f.level, f.levelClose, f.sizeRule, f.reentryRule];
    const steps = [f.thesisStep, f.wrongIfStep, f.levelStep, f.levelClose, f.sizeRuleStep, f.reentryRuleStep];
    return {
        label: t(lang, 'surface.label'),
        icon: PORTFOLIO_ICON,
        blurb: t(lang, 'surface.blurb'),
        scope: 'personal',
        views: [
            { id: 'portfolio', label: t(lang, 'view.portfolio'), requires: CAP, default: true },
            { id: 'coin', label: t(lang, 'view.coin'), requires: CAP, listed: false },
            { id: 'account', label: t(lang, 'view.account'), requires: CAP, listed: false },
        ],
        actions: [
            { id: 'add_holding', requires: CAP, writes: true, fields: [f.symbol, f.quantityAdd, f.note] },
            { id: 'set_quantity', requires: CAP, writes: true, fields: [f.quantityTotal, f.note] },
            { id: 'remove_holding', requires: CAP, writes: true, fields: [] },
            { id: 'follow_coin', requires: CAP, writes: true, fields: [f.symbol] },
            { id: 'add_account', requires: CAP, writes: true, fields: [f.label, f.address, f.chain] },
            { id: 'set_account_coin', requires: CAP, writes: true, fields: [f.symbol, f.amount] },
            { id: 'rename_account', requires: CAP, writes: true, fields: [f.label] },
            { id: 'remove_account', requires: CAP, writes: true, fields: [] },
            { id: 'refresh_account', requires: CAP, writes: false, fields: [] },
            { id: 'set_small', requires: CAP, writes: true, fields: [] },
            { id: 'plan_step', requires: CAP, writes: true, fields: [...steps, f.waitStep] },
            { id: 'set_plan', requires: CAP, writes: true, fields: plan },
            { id: 'set_rules', requires: CAP, writes: true, fields: [f.waitRule, f.rules] },
            ...(blockscout ? [
                { id: 'set_blockscout_key', requires: CAP, writes: true, fields: [f.blockscout] },
                { id: 'remove_blockscout_key', requires: CAP, writes: true, fields: [] },
            ] : []),
            { id: 'set_price_key', requires: CAP, writes: true, fields: [f.apiKey] },
            { id: 'remove_price_key', requires: CAP, writes: true, fields: [] },
        ],
        signals: [],
        console_handoff: false,
        escape_reason: '',
        min_ui: 3,
    };
}
