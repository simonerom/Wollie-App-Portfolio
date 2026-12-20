import { MANUAL, checkLabel, createAccounts } from './accounts.js';
import { GROWN_COLUMNS, SCHEMA } from './schema.js';
import { MAX_HOLDINGS, PortfolioError, blank, checkClose, checkLevel, checkMinutes, checkQuantity, checkSymbol, checkText, readCur, } from './validate.js';
export const PLAN_STEPS = ['thesis', 'wrong_if', 'level', 'size_rule', 'reentry_rule'];
export const SKIPPABLE = [...PLAN_STEPS, 'news_wait_min'];
const str = (v) => (v === null || v === undefined || v === '' ? null : String(v));
const numOrNull = (v) => {
    if (v === null || v === undefined || v === '')
        return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
};
function asHolding(r) {
    const skipped = String(r.plan_skipped ?? '').split(',').filter((s) => SKIPPABLE.includes(s));
    const close = r.level_close === '4h' || r.level_close === '1d' ? r.level_close : null;
    const via = r.plan_via === 'app' || r.plan_via === 'chat' ? r.plan_via : null;
    return {
        symbol: String(r.symbol),
        coinId: str(r.coin_id),
        name: str(r.name),
        quantity: numOrNull(r.quantity) ?? 0,
        note: str(r.note),
        plan: {
            thesis: str(r.thesis),
            wrongIf: str(r.wrong_if),
            level: numOrNull(r.level),
            levelClose: close,
            sizeRule: str(r.size_rule),
            reentryRule: str(r.reentry_rule),
            skipped,
            at: str(r.plan_at),
            via,
        },
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
        inAccounts: [],
        virtual: false,
    };
}
export function symbolFrom(s, fallback) {
    const clean = String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 15);
    if (clean)
        return clean;
    const f = fallback.replace(/^sym:/, '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 15);
    return f || 'COIN';
}
const ACCOUNTS_MARKER = (ownerId) => `accounts_migrated:${ownerId}`;
function keyOf(symbol) {
    try {
        return checkSymbol(symbol);
    }
    catch {
        return null;
    }
}
export function usableKey(r) {
    return r.cgKey && r.cgKeyChecked ? r.cgKey : null;
}
function partsOf(v) {
    if (typeof v !== 'string' || !v)
        return null;
    try {
        const o = JSON.parse(v);
        if (!o || typeof o !== 'object' || Array.isArray(o))
            return null;
        const out = {};
        const n = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
        for (const [k, val] of Object.entries(o)) {
            if (!Array.isArray(val) || n(val[0]) === null)
                continue;
            out[k] = [n(val[0]), n(val[1]), n(val[2])];
        }
        return out;
    }
    catch {
        return null;
    }
}
export function createPortfolioStore(deps) {
    const { db, ownerId } = deps;
    let ready = null;
    async function grow() {
        for (const [table, columns] of Object.entries(GROWN_COLUMNS)) {
            try {
                const cols = await db.getAllAsync(`PRAGMA table_info(${table})`);
                if (cols.length === 0)
                    continue;
                const have = new Set(cols.map((c) => String(c.name).toLowerCase()));
                for (const c of columns) {
                    if (have.has(c.name.toLowerCase()))
                        continue;
                    try {
                        await db.execAsync(`ALTER TABLE ${table} ADD COLUMN ${c.ddl}`);
                    }
                    catch {
                    }
                }
            }
            catch {
            }
        }
    }
    const acc = createAccounts({ db, ownerId, now: deps.now });
    let migrated = false;
    async function cacheGet(key) {
        const r = await db.getFirstAsync('SELECT at, body FROM portfolio_cache WHERE key=?', [key]);
        return r ? { at: String(r.at), body: String(r.body) } : null;
    }
    async function cacheSet(key, at, body) {
        await db.runAsync('INSERT INTO portfolio_cache (key, at, body) VALUES (?,?,?) '
            + 'ON CONFLICT(key) DO UPDATE SET at=excluded.at, body=excluded.body', [key, at, body]);
    }
    async function migrate() {
        const marker = ACCOUNTS_MARKER(ownerId);
        if (await cacheGet(marker)) {
            migrated = true;
            return;
        }
        const held = (await db.getAllAsync('SELECT * FROM portfolio_holding WHERE owner_id=? AND quantity > 0 ORDER BY created_at', [ownerId])).map(asHolding);
        if (held.length) {
            const label = checkLabel(deps.manualLabel ?? 'Manual');
            const first = held.reduce((m, h) => (h.createdAt < m ? h.createdAt : m), held[0].createdAt);
            await db.runAsync('INSERT INTO portfolio_account (owner_id, kind, label, label_lc, read_at, created_at, updated_at) '
                + "VALUES (?, 'manual', ?, ?, NULL, ?, ?) ON CONFLICT(owner_id, label_lc) DO NOTHING", [ownerId, label, label.toLowerCase(), first, deps.now()]);
            const a = await acc.byLabel(label);
            if (a === null || a.kind !== 'manual')
                return;
            const sums = new Map();
            for (const h of held) {
                const id = h.coinId ?? `sym:${h.symbol}`;
                const s = sums.get(id);
                if (s) {
                    s.amount += h.quantity;
                    if (h.createdAt < s.since)
                        s.since = h.createdAt;
                }
                else
                    sums.set(id, { symbol: h.symbol, name: h.name, amount: h.quantity, since: h.createdAt });
            }
            for (const [coinId, s] of sums) {
                await db.runAsync('INSERT INTO portfolio_balance (owner_id, account_id, coin_id, symbol, name, amount, seen_at, first_seen) '
                    + 'VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(account_id, coin_id, seen_at) DO UPDATE SET amount=excluded.amount', [ownerId, a.id, coinId, s.symbol, s.name, s.amount, MANUAL, s.since]);
            }
            await db.runAsync("UPDATE portfolio_account SET read_at=? WHERE owner_id=? AND id=? AND kind='manual'", [MANUAL, ownerId, a.id]);
        }
        await cacheSet(marker, deps.now(), '1');
        migrated = true;
        await db.runAsync("DELETE FROM portfolio_holding WHERE owner_id=? AND quantity > 0 AND thesis IS NULL AND wrong_if IS NULL "
            + "AND level IS NULL AND size_rule IS NULL AND reentry_rule IS NULL AND COALESCE(plan_skipped,'')='' "
            + "AND COALESCE(note,'')=''", [ownerId]);
    }
    async function init() {
        if (ready === null) {
            ready = (async () => {
                if (deps.schemaManaged !== false)
                    await db.execAsync(SCHEMA);
                await grow();
                try {
                    await migrate();
                }
                catch { }
                try {
                    await acc.sweep();
                }
                catch { }
            })();
        }
        return ready;
    }
    async function rows() {
        const r = await db.getAllAsync('SELECT * FROM portfolio_holding WHERE owner_id=? ORDER BY symbol', [ownerId]);
        return r.map(asHolding);
    }
    async function list() {
        await init();
        const own = await rows();
        if (!migrated)
            return own;
        const groups = new Map();
        for (const b of await acc.balances()) {
            let g = groups.get(b.coinId);
            if (!g) {
                g = { amount: 0, since: b.firstSeen, name: b.name, manual: null, chain: null, where: [] };
                groups.set(b.coinId, g);
            }
            g.amount += b.amount;
            if (b.firstSeen < g.since)
                g.since = b.firstSeen;
            if (b.kind === 'manual' && g.manual === null)
                g.manual = b.symbol;
            if (b.kind === 'wallet' && g.chain === null)
                g.chain = b.symbol;
            g.name ??= b.name;
            g.where.push({ accountId: b.accountId, label: b.label, kind: b.kind, amount: b.amount });
        }
        const out = [];
        const seen = new Set();
        const oldestFirst = [...own].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.symbol.localeCompare(b.symbol));
        for (const h of oldestFirst) {
            const key = h.coinId ?? `sym:${h.symbol}`;
            const g = seen.has(key) ? undefined : groups.get(key);
            seen.add(key);
            out.push({ ...h, quantity: g ? g.amount : 0, inAccounts: g ? g.where : [],
                createdAt: g && g.since < h.createdAt ? g.since : h.createdAt });
        }
        for (const [coinId, g] of groups) {
            if (seen.has(coinId))
                continue;
            const sym = coinId.startsWith('sym:') ? symbolFrom(coinId.slice(4), coinId) : symbolFrom(g.manual ?? g.chain, coinId);
            out.push({
                symbol: sym, coinId: coinId.startsWith('sym:') ? null : coinId, name: g.name, quantity: g.amount, note: null,
                plan: { thesis: null, wrongIf: null, level: null, levelClose: null, sizeRule: null, reentryRule: null,
                    skipped: [], at: null, via: null },
                createdAt: g.since, updatedAt: g.since, inAccounts: g.where, virtual: true,
            });
        }
        return out.sort((a, b) => a.symbol.localeCompare(b.symbol) || String(a.coinId).localeCompare(String(b.coinId)));
    }
    async function get(symbol) {
        await init();
        const key = keyOf(symbol);
        if (key === null)
            return null;
        const row = await db.getFirstAsync('SELECT * FROM portfolio_holding WHERE owner_id=? AND symbol=?', [ownerId, key]);
        return row === null ? null : asHolding(row);
    }
    async function find(ref) {
        const all = await list();
        if (!blank(ref.coin)) {
            const c = String(ref.coin).trim();
            const byCoin = all.filter((h) => (h.coinId ?? `sym:${h.symbol}`) === c);
            if (byCoin.length > 1 && !blank(ref.symbol)) {
                const sym = keyOf(ref.symbol) ?? String(ref.symbol).trim().toUpperCase();
                const one = byCoin.filter((h) => h.symbol === sym);
                if (one.length === 1)
                    return one;
            }
            return byCoin;
        }
        if (blank(ref.symbol))
            return [];
        const key = keyOf(ref.symbol);
        const raw = String(ref.symbol).trim().toUpperCase();
        return all.filter((h) => h.symbol === key || h.symbol === raw);
    }
    async function ensureRow(coin) {
        await init();
        if (coin.coinId !== null) {
            const r = await db.getFirstAsync('SELECT * FROM portfolio_holding WHERE owner_id=? AND coin_id=? ORDER BY id LIMIT 1', [ownerId, coin.coinId]);
            if (r !== null)
                return asHolding(r);
        }
        const base = symbolFrom(coin.symbol, coin.coinId ?? coin.symbol);
        const taken = new Set((await rows()).map((h) => h.symbol));
        if (coin.coinId === null && taken.has(base))
            return (await get(base));
        let sym = base;
        for (let i = 2; taken.has(sym); i += 1)
            sym = `${base.slice(0, 15 - String(i).length)}${i}`;
        if ((await count()) >= MAX_HOLDINGS) {
            throw new PortfolioError('too_many', `at most ${MAX_HOLDINGS} coins with a plan`, 'symbol', MAX_HOLDINGS);
        }
        const at = deps.now();
        await db.runAsync('INSERT INTO portfolio_holding (owner_id, symbol, coin_id, name, quantity, created_at, updated_at) '
            + 'VALUES (?,?,?,?,0,?,?) ON CONFLICT(owner_id, symbol) DO NOTHING', [ownerId, sym, coin.coinId, coin.name, at, at]);
        const saved = await get(sym);
        if (saved === null)
            throw new PortfolioError('not_found', 'the coin did not survive its own write', 'symbol');
        return saved;
    }
    async function count() {
        await init();
        const row = await db.getFirstAsync('SELECT COUNT(*) AS n FROM portfolio_holding WHERE owner_id=?', [ownerId]);
        return Number(row?.n ?? 0);
    }
    async function putHolding(input) {
        await init();
        const symbol = checkSymbol(input.symbol);
        const quantity = checkQuantity(input.quantity);
        const note = input.note === undefined ? undefined : checkText('note', input.note);
        const existing = await get(symbol);
        if (existing === null && (await count()) >= MAX_HOLDINGS) {
            throw new PortfolioError('too_many', `at most ${MAX_HOLDINGS} coins in one portfolio`, 'symbol', MAX_HOLDINGS);
        }
        const at = deps.now();
        const sets = ['quantity=excluded.quantity', 'updated_at=excluded.updated_at'];
        if (note !== undefined)
            sets.push('note=excluded.note');
        if (input.coinId !== undefined)
            sets.push('coin_id=excluded.coin_id');
        if (input.name !== undefined)
            sets.push('name=excluded.name');
        await db.runAsync('INSERT INTO portfolio_holding (owner_id, symbol, coin_id, name, quantity, note, created_at, updated_at) '
            + 'VALUES (?,?,?,?,?,?,?,?) '
            + `ON CONFLICT(owner_id, symbol) DO UPDATE SET ${sets.join(', ')}`, [ownerId, symbol, input.coinId ?? null, input.name ?? null, quantity, note ?? null, at, at]);
        const saved = await get(symbol);
        if (saved === null)
            throw new PortfolioError('not_found', 'the holding did not survive its own write', 'symbol');
        if (migrated) {
            const label = checkLabel(deps.manualLabel ?? 'Manual');
            let a = await acc.byLabel(label);
            if (a === null)
                a = await acc.add({ label });
            if (a.kind === 'manual') {
                await acc.setManual(a.label, { coinId: saved.coinId ?? `sym:${saved.symbol}`, symbol: saved.symbol,
                    name: saved.name, amount: quantity });
            }
        }
        return saved;
    }
    async function remove(symbol) {
        await init();
        const key = keyOf(symbol);
        if (key === null)
            return false;
        const r = await db.runAsync('DELETE FROM portfolio_holding WHERE owner_id=? AND symbol=?', [ownerId, key]);
        return r.changes > 0;
    }
    async function mustGet(symbol) {
        const h = await get(symbol);
        if (h === null) {
            throw new PortfolioError('not_found', 'that coin is not in the portfolio — add it first (quantity 0 if none is held)', 'symbol');
        }
        return h;
    }
    async function setPlan(symbol, patch, opts) {
        await init();
        const h = await mustGet(symbol);
        const old = h.plan;
        const replace = opts.replace === true;
        const pick = (v, check, current) => (v !== undefined ? check(v) : replace ? null : current);
        const next = {
            thesis: pick(patch.thesis, (v) => checkText('thesis', v), old.thesis),
            wrongIf: pick(patch.wrongIf, (v) => checkText('wrong_if', v), old.wrongIf),
            level: pick(patch.level, checkLevel, old.level),
            levelClose: pick(patch.levelClose, checkClose, old.levelClose),
            sizeRule: pick(patch.sizeRule, (v) => checkText('size_rule', v), old.sizeRule),
            reentryRule: pick(patch.reentryRule, (v) => checkText('reentry_rule', v), old.reentryRule),
        };
        if (next.level === null)
            next.levelClose = null;
        else if (next.levelClose === null) {
            if (!replace)
                throw new PortfolioError('need_close', "a level needs its close: '4h' or '1d'", 'level_close');
            next.levelClose = '1d';
        }
        const changed = next.thesis !== old.thesis || next.wrongIf !== old.wrongIf || next.level !== old.level
            || next.levelClose !== old.levelClose || next.sizeRule !== old.sizeRule || next.reentryRule !== old.reentryRule;
        if (!changed)
            return h;
        const filled = new Set(PLAN_STEPS.filter((s) => {
            const k = s === 'wrong_if' ? 'wrongIf' : s === 'size_rule' ? 'sizeRule' : s === 'reentry_rule' ? 'reentryRule' : s;
            return next[k] !== null;
        }));
        const skipped = old.skipped.filter((s) => !filled.has(s));
        const at = deps.now();
        await db.runAsync('UPDATE portfolio_holding SET thesis=?, wrong_if=?, level=?, level_unit=?, level_close=?, size_rule=?, '
            + 'reentry_rule=?, plan_skipped=?, plan_at=?, plan_via=?, updated_at=? WHERE owner_id=? AND symbol=?', [next.thesis, next.wrongIf, next.level, next.level === null ? null : 'usd', next.levelClose, next.sizeRule,
            next.reentryRule, skipped.length ? skipped.join(',') : null, at, opts.via, at, ownerId, h.symbol]);
        return mustGet(h.symbol);
    }
    async function skipStep(symbol, field) {
        await init();
        if (!SKIPPABLE.includes(field))
            throw new PortfolioError('bad_field', 'not a step of the plan', 'field');
        const h = await mustGet(symbol);
        if (h.plan.skipped.includes(field))
            return h;
        const skipped = SKIPPABLE.filter((s) => s === field || h.plan.skipped.includes(s));
        await db.runAsync('UPDATE portfolio_holding SET plan_skipped=? WHERE owner_id=? AND symbol=?', [skipped.join(','), ownerId, h.symbol]);
        return mustGet(h.symbol);
    }
    async function rules() {
        await init();
        const r = await db.getFirstAsync('SELECT * FROM portfolio_rules WHERE owner_id=?', [ownerId]);
        const cgKey = deps.keyVault ? await deps.keyVault.get().catch(() => null) : str(r?.cg_key);
        if (r === null) {
            return { newsWaitMin: null, rules: null, displayCur: null, cgKey, cgKeyChecked: null, hideSmall: true, updatedAt: null };
        }
        const newsWaitMin = numOrNull(r.news_wait_min);
        const written = str(r.rules);
        return { newsWaitMin, rules: written,
            displayCur: readCur(r.display_cur), cgKey, cgKeyChecked: cgKey ? str(r.cg_key_checked) : null,
            hideSmall: r.hide_small === null || r.hide_small === undefined || Number(r.hide_small) !== 0,
            updatedAt: newsWaitMin === null && written === null ? null : str(r.updated_at) };
    }
    async function setRules(patch, opts = {}) {
        await init();
        const old = await rules();
        const replace = opts.replace === true;
        const newsWaitMin = patch.newsWaitMin !== undefined ? checkMinutes(patch.newsWaitMin)
            : replace ? null : old.newsWaitMin;
        const text = patch.rules !== undefined ? checkText('rules', patch.rules) : replace ? null : old.rules;
        if (newsWaitMin === old.newsWaitMin && text === old.rules)
            return old;
        await db.runAsync('INSERT INTO portfolio_rules (owner_id, news_wait_min, rules, updated_at) VALUES (?,?,?,?) '
            + 'ON CONFLICT(owner_id) DO UPDATE SET news_wait_min=excluded.news_wait_min, rules=excluded.rules, '
            + 'updated_at=excluded.updated_at', [ownerId, newsWaitMin, text, deps.now()]);
        return rules();
    }
    async function setDisplayCur(cur) {
        await init();
        const want = readCur(cur);
        const old = await rules();
        if (want === old.displayCur)
            return old;
        try {
            await db.runAsync('INSERT INTO portfolio_rules (owner_id, display_cur, updated_at) VALUES (?,?,?) '
                + 'ON CONFLICT(owner_id) DO UPDATE SET display_cur=excluded.display_cur', [ownerId, want, deps.now()]);
        }
        catch {
            return old;
        }
        return rules();
    }
    async function setHideSmall(hide) {
        await init();
        const old = await rules();
        if (old.hideSmall === hide)
            return old;
        try {
            await db.runAsync('INSERT INTO portfolio_rules (owner_id, hide_small, updated_at) VALUES (?,?,?) '
                + 'ON CONFLICT(owner_id) DO UPDATE SET hide_small=excluded.hide_small', [ownerId, hide ? 1 : 0, deps.now()]);
        }
        catch {
            return old;
        }
        return rules();
    }
    async function setApiKey(key, checkedAt = null) {
        await init();
        const vault = deps.keyVault;
        let before;
        try {
            if (vault) {
                before = await vault.get().catch(() => undefined);
                await vault.set(key);
            }
            await db.runAsync('INSERT INTO portfolio_rules (owner_id, cg_key, cg_key_checked, updated_at) VALUES (?,?,?,?) '
                + 'ON CONFLICT(owner_id) DO UPDATE SET cg_key=excluded.cg_key, cg_key_checked=excluded.cg_key_checked', [ownerId, vault ? null : key, key ? checkedAt : null, deps.now()]);
        }
        catch {
            if (vault && before !== undefined)
                await vault.set(before).catch(() => { });
            throw new PortfolioError('key_unsaved', 'the key could not be saved here — try again after the next update', 'key');
        }
        return rules();
    }
    async function markKeyChecked(at, key) {
        await init();
        try {
            if ((await rules()).cgKey !== key)
                return;
            await db.runAsync('INSERT INTO portfolio_rules (owner_id, cg_key_checked, updated_at) VALUES (?,?,?) '
                + 'ON CONFLICT(owner_id) DO UPDATE SET cg_key_checked=excluded.cg_key_checked', [ownerId, at, deps.now()]);
        }
        catch {
        }
    }
    async function saveQuotes(quotes, fetchedAt) {
        await init();
        const at = fetchedAt ?? deps.now();
        for (const [coinId, q] of Object.entries(quotes)) {
            if (blank(coinId))
                continue;
            await db.runAsync('INSERT INTO portfolio_quote (coin_id, usd, eur, btc, usd_24h, eur_24h, btc_24h, fetched_at) '
                + 'VALUES (?,?,?,?,?,?,?,?) '
                + 'ON CONFLICT(coin_id) DO UPDATE SET usd=excluded.usd, eur=excluded.eur, btc=excluded.btc, '
                + 'usd_24h=excluded.usd_24h, eur_24h=excluded.eur_24h, btc_24h=excluded.btc_24h, '
                + 'fetched_at=excluded.fetched_at', [coinId, q.usd, q.eur, q.btc, q.usd24h, q.eur24h, q.btc24h, at]);
        }
    }
    async function lastQuotes(ids) {
        await init();
        const want = [...new Set(ids.filter((id) => !blank(id)))];
        if (!want.length)
            return {};
        const rows = await db.getAllAsync(`SELECT * FROM portfolio_quote WHERE coin_id IN (${want.map(() => '?').join(',')})`, want);
        return Object.fromEntries(rows.map((r) => [String(r.coin_id), {
                usd: numOrNull(r.usd), eur: numOrNull(r.eur), btc: numOrNull(r.btc),
                usd24h: numOrNull(r.usd_24h), eur24h: numOrNull(r.eur_24h), btc24h: numOrNull(r.btc_24h),
                fetchedAt: String(r.fetched_at),
            }]));
    }
    async function movePlan(fromCoin, toCoin, symbol) {
        await init();
        if (fromCoin.startsWith('sym:') || toCoin.startsWith('sym:') || fromCoin === toCoin)
            return;
        await db.runAsync('UPDATE portfolio_holding SET coin_id=? WHERE owner_id=? AND coin_id=? AND symbol=? '
            + 'AND NOT EXISTS (SELECT 1 FROM portfolio_holding h WHERE h.owner_id=? AND h.coin_id=?)', [toCoin, ownerId, fromCoin, symbol, ownerId, toCoin]);
    }
    const inited = (fn) => async (...a) => { await init(); return fn(...a); };
    const isMigrated = inited(async () => migrated);
    async function putSnapshot(s) {
        await init();
        await db.runAsync('INSERT INTO portfolio_snapshot (owner_id, at, usd, eur, btc, complete, note, basis, taken_at, parts) '
            + 'VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(owner_id, at) DO UPDATE SET usd=excluded.usd, eur=excluded.eur, '
            + 'btc=excluded.btc, complete=excluded.complete, note=excluded.note, basis=excluded.basis, '
            + 'taken_at=excluded.taken_at, parts=excluded.parts WHERE excluded.complete >= portfolio_snapshot.complete', [ownerId, s.at, s.usd, s.eur, s.btc, s.complete ? 1 : 0, s.note, s.basis, s.takenAt,
            s.parts ? JSON.stringify(s.parts) : null]);
    }
    async function snapshots(since) {
        await init();
        const r = await db.getAllAsync('SELECT * FROM portfolio_snapshot WHERE owner_id=? AND at >= ? ORDER BY at', [ownerId, since]);
        return r.map((x) => ({
            at: String(x.at), usd: numOrNull(x.usd), eur: numOrNull(x.eur), btc: numOrNull(x.btc),
            complete: Number(x.complete) === 1, note: str(x.note), basis: str(x.basis), takenAt: String(x.taken_at),
            parts: partsOf(x.parts),
        }));
    }
    return {
        ownerId, now: deps.now, dbKey: db,
        init, list, get, find, ensureRow, count, putHolding, remove, setPlan, skipStep, rules, setRules, setDisplayCur, setHideSmall,
        setApiKey, markKeyChecked, saveQuotes, lastQuotes,
        isMigrated, putSnapshot, snapshots, movePlan,
        cacheGet: inited(cacheGet), cacheSet: inited(cacheSet),
        accounts: inited(acc.list), accountByLabel: inited(acc.byLabel), accountById: inited(acc.byId),
        addAccount: inited(acc.add), renameAccount: inited(acc.rename), removeAccount: inited(acc.remove),
        balances: inited(acc.balances), reviewManual: inited(acc.reviewManual),
        setManualCoin: inited(acc.setManual), switchRead: inited(acc.switchRead),
        markAttempt: inited(acc.markAttempt), heldCount: inited(acc.heldCount),
    };
}
