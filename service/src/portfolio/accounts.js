import { CHAINS, detectChain, normalizeAddress, normalizeChain, sameFormat } from '../markets/wallets/chains.js';
import { PortfolioError, blank, checkQuantity } from './validate.js';
export const MAX_ACCOUNTS = 20;
export const MAX_MANUAL_COINS = 60;
export const MAX_WALLET_COINS = 200;
export const MANUAL = 'manual';
const LABEL_MAX = 40;
const RE_LABEL = /^[^\s"'<>|][^"'<>|]*$/;
function json(v) {
    if (typeof v !== 'string' || !v)
        return null;
    try {
        const o = JSON.parse(v);
        return o && typeof o === 'object' && !Array.isArray(o) ? o : null;
    }
    catch {
        return null;
    }
}
const str = (v) => (v === null || v === undefined || v === '' ? null : String(v));
function asAccount(r) {
    const kind = r.kind === 'manual' ? 'manual' : 'wallet';
    const status = r.read_status === 'ok' || r.read_status === 'partial' || r.read_status === 'failed' ? r.read_status : null;
    const chain = normalizeChain(String(r.chain ?? ''));
    const coverage = {};
    for (const [c, st] of Object.entries(json(r.coverage) ?? {})) {
        const id = normalizeChain(c);
        if (id === null || !st || typeof st !== 'object')
            continue;
        coverage[id] = { ok: st.ok === true, doubt: st.doubt === 'empty' || st.doubt === 'tokens' ? st.doubt : null,
            code: typeof st.code === 'string' ? st.code : null, at: typeof st.at === 'string' ? st.at : null };
    }
    return {
        id: Number(r.id), kind, label: String(r.label),
        chain, chains: kind === 'wallet' && chain !== null ? sameFormat(chain) : [], coverage,
        address: str(r.address), readAt: str(r.read_at), triedAt: str(r.tried_at),
        status, code: str(r.read_code), note: str(r.read_note),
        unlisted: Number(r.unlisted ?? 0) || 0, dropped: Number(r.dropped ?? 0) || 0,
        createdAt: String(r.created_at), updatedAt: String(r.updated_at),
    };
}
export function checkLabel(v) {
    const s = blank(v) ? '' : String(v).trim();
    if (!s)
        throw new PortfolioError('bad_label', 'an account needs a name (up to 40 characters)', 'label', LABEL_MAX);
    if (s.length > LABEL_MAX)
        throw new PortfolioError('too_long', `at most ${LABEL_MAX} characters`, 'label', LABEL_MAX);
    if (!RE_LABEL.test(s))
        throw new PortfolioError('bad_label', 'an account name cannot use " \' < > |', 'label');
    if (looksLikeAddress(s))
        throw new PortfolioError('bad_label', 'a name for the account, not its address', 'label');
    return s;
}
export function looksLikeAddress(s) {
    const t = s.trim();
    const base58 = /^[1-9A-HJ-NP-Za-km-z]+$/.test(t) && /\d/.test(t) && /[A-Z]/.test(t) && /[a-z]/.test(t);
    return (base58 && /^[13]/.test(t) && t.length >= 26 && t.length <= 35)
        || (base58 && t.length >= 32 && t.length <= 44)
        || /^0x[0-9a-fA-F]{38,}$/.test(t);
}
export function addressish(s) {
    const t = s.trim();
    return looksLikeAddress(t) || /^0x[0-9a-fA-F]{16,}/.test(t) || /^(bc1|io1)[0-9a-z]{16,}/i.test(t)
        || /^[xyzt]pub[1-9A-HJ-NP-Za-km-z]{16,}/i.test(t) || /^[1-9A-HJ-NP-Za-km-z]{25,}$/.test(t);
}
export function checkAmount(v) {
    try {
        return checkQuantity(v);
    }
    catch (e) {
        if (e instanceof PortfolioError && e.field === 'quantity')
            throw new PortfolioError(e.code, e.message, 'amount', e.max);
        throw e;
    }
}
export function addressKey(chain, address) {
    if (/^0x[0-9a-fA-F]+$/.test(address) || /^bc1/i.test(address))
        return address.toLowerCase();
    return address;
}
export function checkWallet(chainIn, addressIn) {
    const raw = blank(addressIn) ? '' : String(addressIn).trim();
    if (!raw)
        throw new PortfolioError('bad_address', 'a wallet needs its address', 'address');
    let chain = blank(chainIn) ? null : normalizeChain(String(chainIn));
    if (!blank(chainIn) && chain === null) {
        throw new PortfolioError('bad_chain', `unsupported chain — one of ${Object.keys(CHAINS).join(', ')}`, 'chain');
    }
    if (chain === null)
        chain = detectChain(raw) ?? (/^0x[0-9a-fA-F]{40}$/.test(raw) ? 'eth' : null);
    if (chain === null) {
        throw new PortfolioError('bad_address', `not an address of a chain read here (${Object.keys(CHAINS).join(', ')})`, 'address');
    }
    try {
        return { chain, address: normalizeAddress(chain, raw) };
    }
    catch (e) {
        throw new PortfolioError('bad_address', e instanceof Error ? e.message : 'not an address of that chain', 'address');
    }
}
function shareChains(accounts, rows) {
    const keyOf = new Map(rows.map((r) => [Number(r.id), typeof r.address_key === 'string' ? r.address_key : null]));
    const groups = new Map();
    for (const a of accounts) {
        const k = keyOf.get(a.id);
        if (a.kind !== 'wallet' || !k || a.chains.length < 2)
            continue;
        groups.set(k, [...(groups.get(k) ?? []), a]);
    }
    for (const group of groups.values()) {
        if (group.length < 2)
            continue;
        const owned = new Set(group.map((a) => a.chain));
        const first = [...group].sort((x, y) => x.id - y.id)[0];
        for (const a of group) {
            a.chains = a === first ? a.chains.filter((c) => c === a.chain || !owned.has(c)) : [a.chain];
        }
    }
    return accounts;
}
export function createAccounts(deps) {
    const { db, ownerId } = deps;
    async function list() {
        const rows = await db.getAllAsync('SELECT * FROM portfolio_account WHERE owner_id=? ORDER BY kind DESC, label_lc', [ownerId]);
        return shareChains(rows.map(asAccount), rows);
    }
    async function byLabel(label) {
        if (blank(label))
            return null;
        const row = await db.getFirstAsync('SELECT * FROM portfolio_account WHERE owner_id=? AND label_lc=?', [ownerId, String(label).trim().toLowerCase()]);
        if (row === null)
            return null;
        if (row.kind === 'wallet' && row.address_key)
            return (await list()).find((a) => a.id === Number(row.id)) ?? asAccount(row);
        return asAccount(row);
    }
    async function byId(id) {
        const n = Number(id);
        if (!Number.isInteger(n) || n <= 0)
            return null;
        const row = await db.getFirstAsync('SELECT * FROM portfolio_account WHERE owner_id=? AND id=?', [ownerId, n]);
        if (row === null)
            return null;
        if (row.kind === 'wallet' && row.address_key) {
            const all = await list();
            return all.find((a) => a.id === n) ?? asAccount(row);
        }
        return asAccount(row);
    }
    async function mustGet(label) {
        const a = await byLabel(label);
        if (a === null)
            throw new PortfolioError('no_account', 'no account with that name', 'label');
        return a;
    }
    async function add(input) {
        const label = checkLabel(input.label);
        const wallet = !blank(input.address);
        const w = wallet ? checkWallet(input.chain, input.address) : null;
        if (!wallet && !blank(input.chain)) {
            throw new PortfolioError('bad_address', 'a wallet needs its address', 'address');
        }
        const all = await list();
        if (all.length >= MAX_ACCOUNTS) {
            throw new PortfolioError('too_many_accounts', `at most ${MAX_ACCOUNTS} accounts`, 'label', MAX_ACCOUNTS);
        }
        if (all.some((a) => a.label.toLowerCase() === label.toLowerCase())) {
            throw new PortfolioError('label_taken', 'there is already an account with that name', 'label');
        }
        if (w) {
            const key = addressKey(w.chain, w.address);
            const fam = sameFormat(w.chain);
            const same = await db.getFirstAsync(`SELECT label FROM portfolio_account WHERE owner_id=? AND chain IN (${fam.map(() => '?').join(',')}) AND address_key=?`, [ownerId, ...fam, key]);
            if (same)
                throw new PortfolioError('already_added', `that wallet is already the account «${same.label}»`, 'address');
        }
        const at = deps.now();
        await db.runAsync('INSERT INTO portfolio_account (owner_id, kind, label, label_lc, chain, address, address_key, read_at, '
            + 'created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)', [ownerId, w ? 'wallet' : 'manual', label, label.toLowerCase(), w?.chain ?? null, w?.address ?? null,
            w ? addressKey(w.chain, w.address) : null, w ? null : MANUAL, at, at]);
        const saved = await byLabel(label);
        if (saved === null)
            throw new PortfolioError('not_found', 'the account did not survive its own write', 'label');
        return saved;
    }
    async function rename(label, next) {
        const a = await mustGet(label);
        const to = checkLabel(next);
        if (to === a.label)
            return a;
        const clash = await byLabel(to);
        if (clash !== null && clash.id !== a.id) {
            throw new PortfolioError('label_taken', 'there is already an account with that name', 'label');
        }
        await db.runAsync('UPDATE portfolio_account SET label=?, label_lc=?, updated_at=? WHERE owner_id=? AND id=?', [to, to.toLowerCase(), deps.now(), ownerId, a.id]);
        return (await byId(a.id)) ?? a;
    }
    async function remove(label) {
        const a = await mustGet(label);
        await db.runAsync('DELETE FROM portfolio_account WHERE owner_id=? AND id=?', [ownerId, a.id]);
        await db.runAsync('DELETE FROM portfolio_balance WHERE owner_id=? AND account_id=?', [ownerId, a.id]);
        return a;
    }
    async function balances() {
        const rows = await db.getAllAsync('SELECT b.*, a.label, a.kind FROM portfolio_balance b JOIN portfolio_account a ON a.id = b.account_id AND a.owner_id = b.owner_id '
            + 'AND b.seen_at = a.read_at WHERE b.owner_id=? AND b.amount > 0 ORDER BY a.label_lc, b.coin_id', [ownerId]);
        return rows.map((r) => ({
            accountId: Number(r.account_id), label: String(r.label), kind: r.kind === 'manual' ? 'manual' : 'wallet',
            coinId: String(r.coin_id), symbol: str(r.symbol), name: str(r.name), amount: Number(r.amount),
            firstSeen: String(r.first_seen), byChain: json(r.by_chain),
        }));
    }
    async function manualTarget(tx, id, symbol, coin) {
        const account = await tx.getFirstAsync("SELECT label, updated_at FROM portfolio_account WHERE owner_id=? AND id=? AND kind='manual' AND read_at=?", [ownerId, id, MANUAL]);
        if (!account)
            return null;
        const standIn = `sym:${symbol}`;
        const rows = await tx.getAllAsync('SELECT coin_id, amount FROM portfolio_balance WHERE owner_id=? AND account_id=? AND seen_at=? '
            + 'AND (upper(symbol)=? OR coin_id IN (?,?))', [ownerId, id, MANUAL, symbol, coin, standIn]);
        const row = rows[0];
        if (rows.length > 1 || (row && row.coin_id !== coin && row.coin_id !== standIn))
            return null;
        return { id, rev: account.updated_at, label: account.label, symbol, coin,
            prior: row?.coin_id ?? null, amount: row?.amount ?? null };
    }
    function reviewManual(id, symbol, coin) {
        return manualTarget(db, id, symbol, coin);
    }
    async function setManual(label, coin, review) {
        const a = await mustGet(label);
        if (a.kind !== 'manual') {
            throw new PortfolioError('is_wallet', "a wallet's amounts come from its chain — they are read, never typed", 'label');
        }
        const previous = review === undefined ? await writeManual(db, a, coin) : await db.transaction(async (tx) => {
            const current = coin.symbol && await manualTarget(tx, a.id, coin.symbol, coin.coinId);
            if (!current || !review || current.id !== review.id || current.rev !== review.rev ||
                current.label !== review.label || current.symbol !== review.symbol ||
                current.prior !== review.prior || current.amount !== review.amount ||
                (current.coin !== review.coin && review.coin !== `sym:${current.symbol}`)) {
                throw new PortfolioError('stale_account', 'The reviewed manual balance changed.');
            }
            return writeManual(tx, a, coin);
        });
        return { account: (await byId(a.id)) ?? a, previous };
    }
    async function writeManual(db, a, coin) {
        const amountOf = (coinId) => db.getFirstAsync('SELECT amount FROM portfolio_balance WHERE owner_id=? AND account_id=? AND coin_id=? AND seen_at=?', [ownerId, a.id, coinId, MANUAL]);
        const standInId = !coin.coinId.startsWith('sym:') && coin.symbol ? `sym:${coin.symbol.toUpperCase()}` : null;
        const standIn = standInId === null ? null : await amountOf(standInId);
        const prev = (await amountOf(coin.coinId)) ?? standIn;
        const at = deps.now();
        if (!(coin.amount > 0)) {
            await db.runAsync('DELETE FROM portfolio_balance WHERE owner_id=? AND account_id=? AND coin_id=? AND seen_at=?', [ownerId, a.id, coin.coinId, MANUAL]);
        }
        else {
            if (prev === null) {
                const n = await db.getFirstAsync('SELECT COUNT(*) AS n FROM portfolio_balance WHERE owner_id=? AND account_id=? AND seen_at=?', [ownerId, a.id, MANUAL]);
                if (Number(n?.n ?? 0) >= MAX_MANUAL_COINS) {
                    throw new PortfolioError('too_many', `at most ${MAX_MANUAL_COINS} coins in one account`, 'symbol', MAX_MANUAL_COINS);
                }
            }
            await db.runAsync('INSERT INTO portfolio_balance (owner_id, account_id, coin_id, symbol, name, amount, seen_at, first_seen) '
                + 'VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(account_id, coin_id, seen_at) DO UPDATE SET amount=excluded.amount, '
                + 'symbol=excluded.symbol, name=COALESCE(excluded.name, portfolio_balance.name)', [ownerId, a.id, coin.coinId, coin.symbol, coin.name, coin.amount, MANUAL, at]);
        }
        if (standIn !== null) {
            await db.runAsync('DELETE FROM portfolio_balance WHERE owner_id=? AND account_id=? AND coin_id=? AND seen_at=?', [ownerId, a.id, standInId, MANUAL]);
        }
        if (coin.amount > 0 && !coin.coinId.startsWith('sym:') && coin.symbol) {
            await db.runAsync('UPDATE portfolio_holding SET coin_id=?, name=COALESCE(name, ?) WHERE owner_id=? AND coin_id IS NULL AND symbol=? '
                + 'AND NOT EXISTS (SELECT 1 FROM portfolio_holding h WHERE h.owner_id=? AND h.coin_id=?)', [coin.coinId, coin.name, ownerId, coin.symbol.toUpperCase(), ownerId, coin.coinId]);
        }
        await db.runAsync('UPDATE portfolio_account SET updated_at=? WHERE owner_id=? AND id=?', [at, ownerId, a.id]);
        return prev === null ? null : Number(prev.amount);
    }
    async function switchRead(accountId, seenAt, rows, meta) {
        for (const r of rows) {
            const byChain = r.byChain && Object.keys(r.byChain).length ? JSON.stringify(r.byChain) : null;
            await db.runAsync('INSERT INTO portfolio_balance (owner_id, account_id, coin_id, symbol, name, amount, seen_at, first_seen, by_chain) '
                + 'VALUES (?,?,?,?,?,?,?, COALESCE((SELECT p.first_seen FROM portfolio_balance p JOIN portfolio_account a '
                + 'ON a.id = p.account_id AND p.seen_at = a.read_at WHERE p.account_id=? AND p.coin_id=?), ?), ?) '
                + 'ON CONFLICT(account_id, coin_id, seen_at) DO UPDATE SET amount=portfolio_balance.amount + excluded.amount', [ownerId, accountId, r.coinId, r.symbol, r.name, r.amount, seenAt, accountId, r.coinId, seenAt, byChain]);
        }
        const res = await db.runAsync("UPDATE portfolio_account SET read_at=?, tried_at=?, read_status=?, read_code=?, read_note=?, unlisted=?, "
            + "dropped=?" + (meta.coverage ? ', coverage=?' : '') + " WHERE owner_id=? AND id=? AND kind='wallet'", [seenAt, seenAt, meta.status, meta.code, meta.note, meta.unlisted, meta.dropped,
            ...(meta.coverage ? [JSON.stringify(meta.coverage)] : []), ownerId, accountId]);
        if (res.changes === 0) {
            await db.runAsync('DELETE FROM portfolio_balance WHERE owner_id=? AND account_id=? AND seen_at=?', [ownerId, accountId, seenAt]);
            return false;
        }
        await db.runAsync("DELETE FROM portfolio_balance WHERE owner_id=? AND account_id=? AND seen_at<>? "
            + "AND account_id IN (SELECT id FROM portfolio_account WHERE kind='wallet')", [ownerId, accountId, seenAt]);
        return true;
    }
    async function markAttempt(accountId, at, status, code, note) {
        await db.runAsync("UPDATE portfolio_account SET tried_at=?, read_status=?, read_code=?, read_note=? "
            + "WHERE owner_id=? AND id=? AND kind='wallet'", [at, status, code, note, ownerId, accountId]);
    }
    async function heldCount(accountId) {
        const r = await db.getFirstAsync('SELECT COUNT(*) AS n FROM portfolio_balance b JOIN portfolio_account a ON a.id = b.account_id '
            + 'AND b.seen_at = a.read_at WHERE b.owner_id=? AND b.account_id=? AND b.amount > 0', [ownerId, accountId]);
        return Number(r?.n ?? 0);
    }
    async function sweep() {
        await db.runAsync('DELETE FROM portfolio_balance WHERE owner_id=? AND account_id NOT IN '
            + '(SELECT id FROM portfolio_account WHERE owner_id=?)', [ownerId, ownerId]);
    }
    return { list, byLabel, byId, add, rename, remove, balances, reviewManual, setManual, switchRead, markAttempt, heldCount, sweep };
}
