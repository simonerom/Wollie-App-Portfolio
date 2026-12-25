import { blockscoutDenial } from '../markets/blockscout.js';
import { OfflineError, readError, readWallet } from '../markets/wallets/readers.js';
import { CHAINS } from '../markets/wallets/chains.js';
import { MAX_WALLET_COINS } from './accounts.js';
import { usableKey } from './store.js';
export const READ_BUDGET_MS = 60_000;
export const CARRY_MS = 24 * 3_600_000;
export const READ_RETRY_MS = 5 * 60_000;
export function codeOf(e) {
    if (e instanceof OfflineError)
        return 'offline';
    const s = readError(e);
    if (s.includes('rate-limited'))
        return 'rate_limited';
    if (s.includes('timed out'))
        return 'timeout';
    if (s.includes('unreachable'))
        return 'unreachable';
    if (s.includes('returned'))
        return 'bad_response';
    if (s.includes('key rejected'))
        return 'refused';
    return 'failed';
}
const COINS_KEY = 'coins';
function cacheOf(store) {
    return {
        async get() {
            const r = await store.cacheGet(COINS_KEY);
            if (r === null)
                return null;
            const at = Date.parse(r.at);
            return Number.isFinite(at) ? { at, body: r.body } : null;
        },
        async set(at, body) {
            await store.cacheSet(COINS_KEY, new Date(at).toISOString(), body);
        },
    };
}
export function createAccountReader(deps) {
    const clock = deps.now ?? Date.now;
    const inflight = new WeakMap();
    async function readOnce(store, a, budgetMs) {
        const at = store.now();
        const base = { label: a.label, switched: false, coins: 0 };
        if (a.kind !== 'wallet' || a.chain === null || a.address === null) {
            return { ...base, status: 'skipped', code: null };
        }
        const fail = async (status, code, note) => {
            await store.markAttempt(a.id, at, status, code, note).catch(() => undefined);
            return { ...base, status, code };
        };
        const deadline = clock() + budgetMs;
        let apiKey = null;
        try {
            apiKey = store.rules ? usableKey(await store.rules()) : null;
        }
        catch {
            apiKey = null;
        }
        const listOpts = { cache: cacheOf(store), offline: deps.offline, fetch: deps.fetch, now: clock, deadline, apiKey };
        let index = null;
        let listFailed = false;
        const getIndex = async () => {
            if (index)
                return index;
            try {
                index = await deps.coinList.index(listOpts);
                return index;
            }
            catch (e) {
                listFailed = true;
                throw e;
            }
        };
        const address = a.address;
        const chains = a.chains.length ? a.chains : [a.chain];
        const results = await Promise.all(chains.map((c) => readWallet(c, address, {
            offline: deps.offline, fetch: deps.fetch, now: clock, deadline,
            explorer: deps.explorer?.(store.ownerId), listed: async () => getIndex(),
        }).then((raw) => ({ c, raw, err: null }), (err) => ({ c, raw: null, err }))));
        const keptIds = new Set();
        const take = async (c, raw) => {
            const spec = CHAINS[c];
            const rows = new Map();
            const add = (r) => {
                const had = rows.get(r.coinId);
                if (had)
                    had.amount += r.amount;
                else
                    rows.set(r.coinId, { ...r });
            };
            if (raw.native.amount > 0)
                add({ coinId: spec.coin, symbol: spec.symbol, name: spec.name, amount: raw.native.amount });
            let unlisted = 0;
            let dropped = 0;
            let unsized = 0;
            if (raw.tokens.length) {
                try {
                    await getIndex();
                }
                catch { }
                if (index === null || listFailed) {
                    return { fail: 'partial', code: 'coinlist_unavailable', note: 'the CoinGecko coin list could not be had; tokens not mapped' };
                }
                const idx = index;
                if (spec.platform && !idx.covers(spec.platform)) {
                    return { fail: 'partial', code: 'coinlist_unavailable', note: `the coin list does not know ${spec.name} yet` };
                }
                for (const t of raw.tokens) {
                    const hit = idx.lookup(t.platform, t.contract);
                    if (hit === null) {
                        unlisted += 1;
                        continue;
                    }
                    if (t.amount === null) {
                        unsized += 1;
                        continue;
                    }
                    if (!(t.amount > 0))
                        continue;
                    if (!keptIds.has(hit.id) && keptIds.size >= MAX_WALLET_COINS) {
                        dropped += 1;
                        continue;
                    }
                    keptIds.add(hit.id);
                    add({ coinId: hit.id, symbol: t.symbol ?? hit.symbol.toUpperCase(), name: hit.name ?? t.name, amount: t.amount });
                }
            }
            if (unsized > 0)
                return { fail: 'partial', code: 'decimals_unknown', note: `${unsized} listed token(s) of unknown decimals` };
            const t22 = raw.notes.find((n) => n.startsWith('Token-2022'));
            if (t22)
                return { fail: 'partial', code: 'token2022_failed', note: t22.slice(0, 200) };
            const unread = raw.notes.find((n) => n.includes('tokens not read'));
            if (unread)
                return { fail: 'partial', code: 'coinlist_unavailable', note: unread.slice(0, 200) };
            return { rows, unlisted, dropped, notes: raw.notes };
        };
        const before = (await store.balances()).filter((b) => b.accountId === a.id);
        const prevOn = (c) => before.flatMap((b) => {
            const amount = b.byChain ? (b.byChain[c] ?? 0) : (c === a.chain ? b.amount : 0);
            return amount > 0 ? [{ coinId: b.coinId, symbol: b.symbol, name: b.name, amount }] : [];
        });
        const own = results[0];
        if (own.raw === null) {
            const hint = deps.explorer && blockscoutDenial(own.err);
            return fail('failed', codeOf(own.err), hint || (own.err instanceof Error ? own.err.message.slice(0, 200) : null));
        }
        const mine = await take(a.chain, own.raw);
        if ('fail' in mine)
            return fail(mine.fail, mine.code, mine.note);
        const ownSpec = CHAINS[a.chain];
        if (mine.rows.size === 0 && a.code !== 'empty_unconfirmed' && prevOn(a.chain).length > 0) {
            return fail('partial', 'empty_unconfirmed', 'read empty; a second read confirms it');
        }
        if (mine.rows.size > 0 && a.code !== 'tokens_unconfirmed' && ![...mine.rows.keys()].some((k) => k !== ownSpec.coin)) {
            if (prevOn(a.chain).some((r) => r.coinId !== ownSpec.coin)) {
                return fail('partial', 'tokens_unconfirmed', 'read no tokens where there were some; a second read confirms it');
            }
        }
        const coverage = {};
        const perChain = [{ c: a.chain, rows: [...mine.rows.values()] }];
        let unlisted = mine.unlisted;
        let dropped = mine.dropped;
        const unreadChains = [];
        for (const r of results.slice(1)) {
            const was = a.coverage[r.c];
            const fresh = was?.ok && was.at && Date.parse(at) - Date.parse(was.at) <= CARRY_MS;
            const keep = (code, doubt) => {
                perChain.push({ c: r.c, rows: fresh ? prevOn(r.c) : [] });
                coverage[r.c] = { ok: Boolean(fresh), doubt: fresh ? doubt : null, code, at: was?.at ?? null };
                if (code !== null)
                    unreadChains.push(CHAINS[r.c].name);
            };
            if (r.raw === null) {
                keep(codeOf(r.err), was?.doubt ?? null);
                continue;
            }
            const got = await take(r.c, r.raw);
            if ('fail' in got) {
                keep(got.code, was?.doubt ?? null);
                continue;
            }
            const held = was?.ok ? prevOn(r.c) : [];
            const native = CHAINS[r.c].coin;
            if (got.rows.size === 0 && held.length > 0 && was?.doubt !== 'empty') {
                keep(null, 'empty');
                continue;
            }
            if (got.rows.size > 0 && held.some((x) => x.coinId !== native) && was?.doubt !== 'tokens'
                && ![...got.rows.keys()].some((k) => k !== native)) {
                keep(null, 'tokens');
                continue;
            }
            perChain.push({ c: r.c, rows: [...got.rows.values()] });
            coverage[r.c] = { ok: true, doubt: null, code: null, at };
            unlisted += got.unlisted;
            dropped += got.dropped;
        }
        const many = chains.length > 1;
        const rows = new Map();
        for (const { c, rows: list } of perChain) {
            for (const x of list) {
                const had = rows.get(x.coinId);
                if (had) {
                    had.amount += x.amount;
                    if (had.byChain)
                        had.byChain[c] = (had.byChain[c] ?? 0) + x.amount;
                }
                else {
                    rows.set(x.coinId, { coinId: x.coinId, symbol: x.symbol, name: x.name, amount: x.amount,
                        ...(many ? { byChain: { [c]: x.amount } } : {}) });
                }
            }
        }
        const capped = own.raw.notes.find((n) => n.startsWith('stopped after'));
        const code = capped ? 'scan_capped' : unreadChains.length ? 'chain_unread' : null;
        const note = capped ? capped.slice(0, 200) : unreadChains.length ? `not read this time: ${unreadChains.join(', ')}` : null;
        const switched = await store.switchRead(a.id, at, [...rows.values()], {
            status: 'ok', code, note, unlisted, dropped, ...(many ? { coverage } : {}),
        });
        return { ...base, status: 'ok', code, switched, coins: rows.size };
    }
    function refresh(store, accountId, budgetMs = READ_BUDGET_MS) {
        const key = store.dbKey ?? store;
        let map = inflight.get(key);
        if (!map) {
            map = new Map();
            inflight.set(key, map);
        }
        const k = `${store.ownerId ?? 0}:${accountId}`;
        const out = map.get(k);
        if (out)
            return out;
        const run = (async () => {
            try {
                const a = await store.accountById(accountId);
                if (a === null)
                    return { label: '', status: 'skipped', code: null, switched: false, coins: 0 };
                return await readOnce(store, a, budgetMs);
            }
            catch (e) {
                return { label: '', status: 'failed', code: codeOf(e), switched: false, coins: 0 };
            }
        })();
        map.set(k, run);
        void run.finally(() => map.delete(k)).catch(() => undefined);
        return run;
    }
    async function refreshStale(store, maxAgeMs, opts = {}) {
        const now = clock();
        const retry = opts.retryMs ?? READ_RETRY_MS;
        let accounts;
        try {
            accounts = await store.accounts();
        }
        catch {
            return [];
        }
        const due = accounts.filter((a) => a.kind === 'wallet'
            && (a.readAt === null || now - Date.parse(a.readAt) > maxAgeMs)
            && (a.triedAt === null || a.triedAt === a.readAt || now - Date.parse(a.triedAt) > retry));
        return Promise.all(due.map((a) => refresh(store, a.id, opts.budgetMs)));
    }
    function reading(store) {
        const map = inflight.get(store.dbKey ?? store);
        const mine = `${store.ownerId ?? 0}:`;
        return map ? [...map.keys()].filter((k) => k.startsWith(mine)).map((k) => Number(k.slice(mine.length))) : [];
    }
    return { refresh, refreshStale, reading };
}
export async function within(p, ms) {
    let timer;
    const cut = new Promise((res) => { timer = setTimeout(() => res(null), Math.max(0, ms)); });
    try {
        return await Promise.race([p, cut]);
    }
    finally {
        if (timer !== undefined)
            clearTimeout(timer);
    }
}
