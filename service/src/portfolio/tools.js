import { renamed } from '../tools.js';
import { CHAINS, shortAddress } from '../markets/wallets/chains.js';
import { checkAmount } from './accounts.js';
import { addressish } from './accounts.js';
import { KNOWN } from './known.js';
import { LIMB_DEADLINE_MS, RESOLVE_DEADLINE_MS } from './quotes.js';
import { within } from './reader.js';
import { usableKey } from './store.js';
import { PortfolioError, blank, checkSymbol } from './validate.js';
import { answeredOf, valuate } from './valuation.js';
import { isSmall } from './small.js';
import { walletTransactions } from './transactions.js';
const say = (o) => JSON.stringify(o, (_k, v) => (v === null ? undefined : v));
function refusal(e) {
    if (e instanceof PortfolioError)
        return say({ error: e.message, field: e.field, max: e.max });
    throw e;
}
const r1 = (v) => (v === null ? null : Math.round(v * 10) / 10);
const r2 = (v) => (v === null ? null : Math.round(v * 100) / 100);
const r8 = (v) => (v === null ? null : Number(v.toFixed(8)));
const sig = (v) => (v === null ? null : Number(v.toPrecision(6)));
function symbolOf(v) {
    try {
        return checkSymbol(v);
    }
    catch {
        return 'invalid symbol';
    }
}
function labelOf(v) {
    const s = blank(v) ? '' : String(v).trim();
    if (!s)
        return 'no account';
    return addressish(s) ? 'an address' : s.slice(0, 40);
}
function refsOf(v) {
    if (blank(v) || (Array.isArray(v) && !v.length))
        return null;
    const list = (Array.isArray(v) ? v : String(v).split(/[\s,]+/)).slice(0, 60);
    const ok = new Set();
    const refused = new Set();
    for (const x of list) {
        const raw = String(x ?? '').trim();
        if (/^[a-z0-9][a-z0-9-]{1,80}$/.test(raw) && raw.includes('-')) {
            ok.add(raw);
            continue;
        }
        try {
            ok.add(checkSymbol(x));
        }
        catch {
            refused.add(raw.slice(0, 15));
        }
    }
    return { ok: [...ok], refused: [...refused] };
}
const DAY_MS = 86_400_000;
const STALE_READ_MS = 30 * 60_000;
const SHOWN = 40;
export function portfolioModuleTools(source, opts) {
    const prefix = opts.prefix ?? 'portfolio_';
    const m = prefix === '' ? '' : 'markets_';
    const howToRead = `distance_pct is the fall from the price at as_of to their level — not a close: whether `
        + `the level triggered is decided by the last CLOSED candle of their timeframe (${m}crypto_analysis). `
        + `Never pass stable coins to ${m}crypto_analysis / ${m}crypto_reaction / ${m}market_context. `
        + 'The total is as of balances_as_of (the oldest wallet read): name any account whose status is not ok, '
        + 'and when it was last read; a manual account is as of set_at.';
    return renamed(limbs(source, opts, howToRead, `${prefix}holdings`), 'portfolio_', prefix);
}
export function notRead(a) {
    if (a.chains.length > 1) {
        return `read on ${a.chains.map((c) => CHAINS[c].name).join(', ')} (other chains not); `
            + 'staked or lent positions not read; on BNB Chain and RPC fallbacks only tokens CoinGecko lists; on IoTeX native IOTX only';
    }
    switch (a.chain) {
        case 'eth':
        case 'polygon':
        case 'bsc':
        case 'base':
        case 'arb':
        case 'op':
            return `read on ${CHAINS[a.chain].name} only (another account of this address reads the others); staked or lent positions not read`;
        case 'iotex': return 'native IOTX only; staked buckets and XRC-20 tokens not read';
        case 'sui': return 'liquid coins only; staked SUI not read';
        case 'sol': return 'stake accounts not read';
        case 'btc': return a.address && /^[xyz]pub/.test(a.address) ? null : 'this address only (an xpub/zpub reads the whole wallet)';
        default: return null;
    }
}
function accountOut(a) {
    const x = a.account;
    return {
        label: x.label,
        kind: x.kind,
        chain: x.chain,
        chains: x.chains.length > 1 ? x.chains : null,
        unread_chains: Object.entries(x.coverage).filter(([, st]) => st?.code).map(([c]) => c),
        unread_chain_details: Object.entries(x.coverage).filter(([, st]) => st?.code).map(([chain, st]) => ({
            chain, code: st.code, last_success_at: st.at ?? null, saved_balance_carried: st.ok,
        })),
        address: x.address ? shortAddress(x.address) : null,
        value: a.value && { usd: r2(a.value.usd), eur: r2(a.value.eur), btc: r8(a.value.btc) },
        unpriced_coins: a.unpriced || null,
        read_at: x.kind === 'wallet' ? x.readAt : null,
        set_at: x.kind === 'manual' ? x.updatedAt : null,
        status: x.kind === 'wallet' ? (x.status ?? 'never read') : null,
        code: x.code,
        read_note: x.note,
        unlisted: x.unlisted || null,
        dropped: x.dropped || null,
        not_read: notRead(x),
    };
}
function outcomeOut(o) {
    return { label: o.label, status: o.status, code: o.code, coins: o.status === 'ok' ? o.coins : null };
}
const planEcho = (h) => ({
    thesis: h.plan.thesis, wrong_if: h.plan.wrongIf, level: h.plan.level, level_close: h.plan.levelClose,
    size_rule: h.plan.sizeRule, reentry_rule: h.plan.reentryRule, answered: answeredOf(h.plan),
});
export async function overlapsFor(s, accountId) {
    const all = await s.balances();
    const mine = all.filter((b) => b.accountId === accountId);
    const out = mine.map((b) => {
        const others = all.filter((o) => o.coinId === b.coinId && o.accountId !== accountId && o.kind !== b.kind);
        return others.length ? { coin: b.coinId, symbol: b.symbol, also_in: others.map((o) => o.label) } : null;
    }).filter((x) => x !== null);
    return out.length ? out : null;
}
export async function coinForManual(s, quotes, symbol, coin, accountId) {
    const sym = checkSymbol(symbol);
    if (blank(coin) && accountId !== undefined) {
        const here = (await s.balances()).filter((b) => b.accountId === accountId
            && String(b.symbol ?? '').toUpperCase() === sym && !b.coinId.startsWith('sym:'));
        if (here.length === 1)
            return { symbol: sym, coinId: here[0].coinId, name: here[0].name, candidates: null, failed: false };
    }
    if (blank(coin) && !Object.prototype.hasOwnProperty.call(KNOWN, sym)) {
        const known = (await s.find({ symbol: sym }))
            .filter((h) => h.coinId !== null && (!h.virtual || h.inAccounts.some((w) => w.kind === 'manual')));
        if (known.length === 1)
            return { symbol: sym, coinId: known[0].coinId, name: known[0].name, candidates: null, failed: false };
    }
    const r = await quotes.resolve(sym, { coin: blank(coin) ? undefined : coin, deadlineMs: RESOLVE_DEADLINE_MS,
        key: usableKey(await s.rules()) });
    return {
        symbol: sym, coinId: r.coinId ?? `sym:${sym}`, name: r.name,
        candidates: r.candidates ? r.candidates.map((c) => ({ id: c.id, name: c.name })) : null,
        failed: r.failed === true,
    };
}
export async function oneCoin(s, symbol, coin) {
    const found = await s.find({ coin: blank(coin) ? undefined : coin, symbol });
    if (found.length > 1) {
        throw new PortfolioError('ambiguous', `two coins answer to that symbol — pass coin: ${found.map((h) => `'${h.coinId ?? h.symbol}' (${h.name ?? h.symbol})`).join(' or ')}`, 'coin');
    }
    return found[0] ?? null;
}
function limbs(source, opts, howToRead, holdingsLimb) {
    const { quotes, clock, reader } = opts;
    const dayOf = (iso) => (clock ? clock.dayOf(iso) : iso.slice(0, 10));
    const today = () => (clock ? clock.today() : new Date().toISOString().slice(0, 10));
    const ageDays = (day) => Math.max(0, Math.round((Date.parse(`${today()}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / DAY_MS));
    function planOut(h, stale, distancePct) {
        const p = h.plan;
        const answered = answeredOf(p);
        if (answered === 0)
            return undefined;
        const written = p.at ? dayOf(p.at) : null;
        return {
            thesis: p.thesis,
            wrong_if: p.wrongIf,
            invalidation: p.level === null ? null : {
                below_usd: p.level, close: p.levelClose, distance_pct: stale ? null : r1(distancePct),
            },
            size_rule: p.sizeRule,
            reentry_rule: p.reentryRule,
            answered,
            written,
            via: p.via,
            age_days: written ? ageDays(written) : null,
        };
    }
    function holdingOut(v) {
        return {
            symbol: v.symbol,
            coin: v.coinId,
            name: v.name,
            quantity: v.quantity,
            in_accounts: v.inAccounts.length ? v.inAccounts.map((w) => ({ account: w.label, amount: w.amount })) : null,
            note: v.note,
            stable: v.stable,
            price: v.price && {
                usd: sig(v.price.usd), eur: sig(v.price.eur), btc: sig(v.price.btc),
                change_24h_pct: r2(v.price.change24h.usd),
            },
            price_as_of: v.saved ? v.priceAt : null,
            value: v.value && { usd: r2(v.value.usd), eur: r2(v.value.eur), btc: r8(v.value.btc) },
            share_pct: r1(v.sharePct),
            unpriced: v.unpriced,
            plan: planOut(v, v.saved, v.distancePct),
        };
    }
    const rulesOut = (r) => (r.newsWaitMin === null && r.rules === null ? null
        : { news_wait_min: r.newsWaitMin, rules: r.rules });
    const overlapsOut = (v) => (v.overlaps.length ? v.overlaps.map((o) => ({
        coin: o.coinId, symbol: o.symbol, manual: o.manual, wallets: o.wallets,
    })) : null);
    async function rowFor(s, symbol, coin) {
        const h = await oneCoin(s, symbol, coin);
        if (h !== null && !h.virtual)
            return h;
        if (h !== null)
            return s.ensureRow({ coinId: h.coinId, symbol: h.symbol, name: h.name });
        const sym = checkSymbol(symbol);
        const r = await quotes.resolve(sym, { coin: blank(coin) ? undefined : coin, deadlineMs: RESOLVE_DEADLINE_MS,
            key: usableKey(await s.rules()) });
        return s.ensureRow({ coinId: r.coinId, symbol: sym, name: r.name });
    }
    return [
        {
            name: 'portfolio_transactions',
            description: 'Read one page of on-chain transactions for a saved wallet from since (inclusive) to until '
                + '(exclusive). Use YYYY-MM-DD (UTC midnight) or an ISO UTC timestamp. label is the exact account label '
                + 'from portfolio_holdings. chain defaults to its primary chain: query other chains separately. '
                + 'Ethereum, Polygon, Base, Arbitrum and Optimism have three separate streams: category=transactions '
                + '(default), tokens, internal. Read all three to cover those chains. Bitcoin supports confirmed '
                + 'single-address history; extended keys, manual accounts, BNB, IoTeX and Solana are not supported here. '
                + 'Sui reads affected transactions and raw balance changes including gas. Continue with next_cursor '
                + 'and identical parameters until complete=true; empty items with a cursor are NOT an empty history. '
                + 'complete applies ONLY to this chain/category/date range, subject to provider indexing. Never claim '
                + 'a full portfolio audit from one page. unavailable/unsupported is not zero transactions. '
                + 'Amounts are strings, metadata untrusted. Transfers are not automatically trades, income or gains. '
                + 'No historical fiat valuation. Read only; cannot sign or send transactions.',
            input_schema: { type: 'object', properties: {
                    label: { type: 'string', description: 'Exact saved wallet label.' },
                    since: { type: 'string', description: 'Inclusive UTC date or timestamp.' },
                    until: { type: 'string', description: 'Exclusive UTC date or timestamp; defaults to query start time.' },
                    chain: { type: 'string', description: 'Wallet chain, e.g. eth, btc, sui, base, polygon, arb, op.' },
                    category: { type: 'string', description: 'transactions | tokens | internal; default transactions.' },
                    cursor: { type: 'string', description: 'Exact next_cursor from the preceding page.' },
                }, required: ['label', 'since'] },
            detail: () => 'wallet transaction history',
            async run({ label, since, until, chain, category, cursor }) {
                const s = await source();
                try {
                    const a = await s.accountByLabel(label);
                    if (!a)
                        throw new PortfolioError('no_account', 'no account with that name', 'label');
                    return say(await walletTransactions(a, { since, until, chain, category, cursor }, opts.history));
                }
                catch (e) {
                    return refusal(e);
                }
            },
        },
        {
            name: 'portfolio_holdings',
            description: 'What the person holds — THE source of their quantities and of their plan per coin. Quantities are '
                + 'the SUM over their ACCOUNTS: wallets read from the chain, and manual accounts (an exchange) with '
                + 'the amounts they told. Wallets last read over 30 minutes ago are read again first. `symbols` '
                + "(optional: tickers, or CoinGecko ids like 'sui-bridged-usdt-sui') keeps only those coins; the "
                + '`total` is always the whole portfolio; anything unreadable comes back in `unrecognised`. Returns '
                + '`as_of` (the OLDEST price used — say how old THAT one is), `balances_as_of` (the oldest wallet '
                + 'read), `stale: true` when a price is a saved one, `total` {usd, eur, btc, change_24h_pct — IN '
                + 'DOLLARS, like every change_24h_pct here}, `stable_usd`, `holdings` by value (the first 40; '
                + '`other` {count, value_usd} for the rest; `small` {count, value_usd, symbols} = coins under $1 the person '
                + 'hides — in the total, out of the list; pass their symbols to see them), each: `symbol`, `coin` (its CoinGecko id — two coins can '
                + 'share a symbol: USDT on Ethereum vs USDT bridged to Sui), `name`, `quantity`, `in_accounts` '
                + '[{account, amount}], `note`, `stable`, `price`, `price_as_of` (only a saved one), `value`, '
                + "`share_pct`, `unpriced` ('unknown' | 'no_price' | 'no_quote' — never zero), `plan` in THEIR words "
                + "({thesis, wrong_if, invalidation {below_usd, close, distance_pct}, size_rule, reentry_rule, answered "
                + 'of 5, written, via, age_days}); then `accounts` [{label, kind, chain, address (shortened), value, '
                + 'read_at | set_at, status, code, chains (every chain one address is read on), unread_chains (of those, '
                + 'the ones that did not answer this time), unread_chain_details [{chain, code, last_success_at, '
                + 'saved_balance_carried}] and read_note. State precisely which networks failed, the reason and '
                + 'whether saved amounts still contribute. Explorer access denied is not a wallet credential error. '
                + 'A successful native/token balance read does not prove that transaction history is accessible. unlisted (tokens CoinGecko '
                + 'does not list, not counted), not_read '
                + '(what that chain is not read for — say it when it matters)}], `overlaps` (a coin in a manual '
                + 'account AND a wallet: both can be real, an exchange and a wallet — but if the manual amount was '
                + 'copied from that wallet it counts twice: mention it once and ask), '
                + '`reading` (wallets still being read), `rules`. Quantity 0 = a coin followed with a plan, none held. '
                + 'A memory that lists quantities is OLDER than this: never quote it. Read `how_to_read`.',
            input_schema: {
                type: 'object',
                properties: {
                    symbols: { type: 'array', items: { type: 'string' }, description: 'Only these coins; the total stays whole.' },
                },
            },
            detail: ({ symbols }) => {
                const n = Array.isArray(symbols) ? symbols.length : blank(symbols) ? 0 : String(symbols).split(/[\s,]+/).length;
                return n ? `${n} symbol${n === 1 ? '' : 's'}` : 'all';
            },
            async run({ symbols }) {
                const started = Date.now();
                const s = await source();
                const rules = await s.rules();
                if (reader)
                    await within(reader.refreshStale(s, STALE_READ_MS), 4_000);
                const left = Math.max(2_000, Math.min(LIMB_DEADLINE_MS, 15_000 - (Date.now() - started)));
                const v = await valuate(s, quotes, { deadlineMs: left, clock, key: usableKey(rules) });
                const all = [...v.coins, ...v.stables, ...v.watches];
                const asked = refsOf(symbols);
                const wanted = asked && asked.ok.length ? asked.ok : null;
                const matches = (h, ref) => h.symbol === ref || h.coinId === ref;
                const listed = wanted ? all.filter((h) => wanted.some((w) => matches(h, w))) : all;
                const tiny = !wanted && rules.hideSmall ? listed.filter(isSmall) : [];
                const rows = tiny.length ? listed.filter((h) => !tiny.includes(h)) : listed;
                const missing = wanted ? wanted.filter((w) => !all.some((h) => matches(h, w))) : [];
                const shown = rows.slice(0, SHOWN);
                const rest = rows.slice(SHOWN);
                const restUsd = rest.reduce((sum, h) => sum + (h.value?.usd ?? 0), 0);
                const out = reader ? reader.reading(s) : [];
                const reading = v.accounts.filter((a) => out.includes(a.account.id)).map((a) => a.account.label);
                return say({
                    source: v.source,
                    as_of: v.asOf,
                    balances_as_of: v.balancesAsOf,
                    stale: v.stale || null,
                    total: v.total && {
                        usd: r2(v.total.usd), eur: r2(v.total.eur), btc: r8(v.total.btc),
                        change_24h_pct: r2(v.total.change24h.usd),
                    },
                    stable_usd: r2(v.stableUsd),
                    holdings: shown.map((h) => holdingOut(h)),
                    other: rest.length ? { count: rest.length, value_usd: r2(restUsd) } : null,
                    small: tiny.length ? { count: tiny.length, value_usd: r2(tiny.reduce((sum, h) => sum + (h.value?.usd ?? 0), 0)),
                        symbols: tiny.slice(0, 20).map((h) => h.symbol) } : null,
                    accounts: v.accounts.length ? v.accounts.map(accountOut) : null,
                    overlaps: overlapsOut(v),
                    reading: reading.length ? reading : null,
                    not_in_portfolio: missing.length ? missing : null,
                    unrecognised: asked && asked.refused.length ? asked.refused : null,
                    rules: rulesOut(rules),
                    how_to_read: howToRead,
                });
            },
        },
        {
            name: 'portfolio_add_account',
            description: 'Add an ACCOUNT to their Portfolio: a WALLET (pass `address`) read from its chain — never typed — or, '
                + 'with no address, a MANUAL account (an exchange, cash) whose amounts they tell you '
                + '(portfolio_set_account_coin). `label` is their name for it (up to 40 characters, unique). `address`: '
                + 'a Bitcoin address or an xpub/ypub/zpub (the whole wallet), a 0x… Ethereum or Sui address, a Solana '
                + 'address, an io1…/0x… IoTeX address. A 0x… address of 40 digits is read on EVERY chain that writes it '
                + 'so (Ethereum, Polygon, BNB Chain, Base, Arbitrum, Optimism, IoTeX), in one account: never add it '
                + "twice, once per chain. `chain` ('btc' | 'eth' | 'sui' | 'sol' | 'iotex' | 'polygon' | 'bsc' | 'base' | "
                + "'arb' | 'op') is not needed: pass it only to say which chain it was given for. A token on any of those "
                + 'chains comes from the wallet: never a manual account for it. A wallet is read at once: `read` {status, code, coins} '
                + "or 'reading' when it takes longer (it lands in the Portfolio by itself). `overlaps` = coins this "
                + 'wallet holds that a manual account also lists — ask whether to take them out of the manual one. '
                + 'The value comes from portfolio_holdings, never from here.',
            input_schema: {
                type: 'object',
                properties: {
                    label: { type: 'string', description: 'Their name for it, unique.' },
                    address: { type: 'string', description: 'A wallet address or xpub; absent for a manual account.' },
                    chain: { type: 'string', description: 'Rarely needed: btc | eth | sui | sol | iotex | polygon | bsc | base | arb | op.' },
                },
                required: ['label'],
            },
            detail: ({ label }) => labelOf(label),
            async run({ label, address, chain }) {
                const s = await source();
                try {
                    const a = await s.addAccount({ label, address: blank(address) ? undefined : address,
                        chain: blank(chain) ? undefined : chain });
                    let read = null;
                    if (a.kind === 'wallet' && reader) {
                        const o = await within(reader.refresh(s, a.id), 8_000);
                        read = o === null ? 'reading' : outcomeOut(o);
                    }
                    const overlaps = a.kind === 'wallet' ? await overlapsFor(s, a.id) : null;
                    return say({
                        saved: { label: a.label, kind: a.kind, chain: a.chain, address: a.address ? shortAddress(a.address) : null },
                        read,
                        not_read: notRead(a),
                        overlaps,
                        value_later: `call ${holdingsLimb} for what it is worth`,
                    });
                }
                catch (e) {
                    return refusal(e);
                }
            },
        },
        {
            name: 'portfolio_remove_account',
            description: 'Remove one of their accounts from the Portfolio, by its `label`. What it held leaves the total; the '
                + 'plans of its coins stay. Say which coins leave with it. Returns {removed, coins_leaving}.',
            input_schema: {
                type: 'object',
                properties: { label: { type: 'string', description: 'The account to remove.' } },
                required: ['label'],
            },
            detail: ({ label }) => labelOf(label),
            async run({ label }) {
                const s = await source();
                try {
                    const lc = blank(label) ? '' : String(label).trim().toLowerCase();
                    const before = (await s.balances()).filter((b) => b.label.toLowerCase() === lc);
                    const a = await s.removeAccount(label);
                    return say({ removed: a.label, coins_leaving: before.map((b) => b.symbol ?? b.coinId) });
                }
                catch (e) {
                    return refusal(e);
                }
            },
        },
        {
            name: 'portfolio_rename_account',
            description: 'Rename one of their accounts: `label` its current name, `new_label` the new one. Returns {renamed}.',
            input_schema: {
                type: 'object',
                properties: {
                    label: { type: 'string', description: 'Its current name.' },
                    new_label: { type: 'string', description: 'The new name, unique, up to 40 characters.' },
                },
                required: ['label', 'new_label'],
            },
            detail: ({ label }) => labelOf(label),
            async run({ label, new_label }) {
                const s = await source();
                try {
                    const a = await s.renameAccount(label, new_label);
                    return say({ renamed: { to: a.label } });
                }
                catch (e) {
                    return refusal(e);
                }
            },
        },
        {
            name: 'portfolio_set_account_coin',
            description: 'Set how much of a coin a MANUAL account holds (an exchange, cash — a wallet refuses: its amounts come '
                + 'from the chain). `amount` is the NEW TOTAL in that account now — never the amount just bought or '
                + 'sold: for «ho comprato 0,5 su Binance» read portfolio_holdings first, add, pass the sum, and say the '
                + "total back. 0 takes the coin out of that account. `symbol` as they call it ('NIL', 'bitcoin'); "
                + "`coin` (optional): a CoinGecko id like 'nillion' — to pick one of the `candidates` an earlier call "
                + 'returned. BEFORE setting, check portfolio_holdings: if the coin is already in ANOTHER account, ask '
                + 'whether this is the same coin or in addition. A trade out of a WALLET is never typed here: '
                + 'portfolio_refresh_accounts once it is confirmed. Returns `saved`, `previous_amount`, `candidates` '
                + '(the first was taken: say which), `retry` when CoinGecko did not answer (saved without a price).',
            input_schema: {
                type: 'object',
                properties: {
                    label: { type: 'string', description: 'A manual account.' },
                    symbol: { type: 'string', description: "The coin: 'NIL', 'BTC', or its name." },
                    amount: { type: 'number', description: 'The NEW TOTAL in that account; 0 removes it.' },
                    coin: { type: 'string', description: "A CoinGecko id like 'nillion', never a ticker." },
                },
                required: ['label', 'symbol', 'amount'],
            },
            detail: ({ label, symbol }) => `${labelOf(label)} ${symbolOf(symbol)}`,
            async run({ label, symbol, amount, coin }) {
                const s = await source();
                try {
                    const sym = checkSymbol(symbol);
                    const qty = checkAmount(amount);
                    const a = await s.accountByLabel(label);
                    if (a === null)
                        throw new PortfolioError('no_account', 'no account with that name', 'label');
                    if (a.kind !== 'manual') {
                        throw new PortfolioError('is_wallet', "a wallet's amounts come from its chain — they are read, never typed", 'label');
                    }
                    const c = await coinForManual(s, quotes, sym, coin, a.id);
                    const res = await s.setManualCoin(a.label, { coinId: c.coinId, symbol: sym, name: c.name, amount: qty });
                    let switched = null;
                    if (!blank(coin)) {
                        const others = (await s.balances()).filter((b) => b.accountId === a.id && b.coinId !== c.coinId
                            && String(b.symbol ?? '').toUpperCase() === sym);
                        for (const b of others) {
                            await s.setManualCoin(a.label, { coinId: b.coinId, symbol: b.symbol, name: b.name, amount: 0 });
                            switched = (switched ?? 0) + b.amount;
                            await s.movePlan(b.coinId, c.coinId, sym);
                        }
                    }
                    return say({
                        saved: { account: res.account.label, symbol: sym, coin: c.coinId.startsWith('sym:') ? null : c.coinId, amount: qty },
                        previous_amount: res.previous ?? switched,
                        candidates: c.candidates,
                        retry: c.failed ? 'CoinGecko did not answer the lookup: saved without a price; setting it again retries' : null,
                        overlaps: await overlapsFor(s, a.id),
                    });
                }
                catch (e) {
                    return refusal(e);
                }
            },
        },
        {
            name: 'portfolio_refresh_accounts',
            description: 'Read their wallets again now — after a trade out of a wallet is confirmed, or when a wallet shows an '
                + 'old read. `label` (optional) one account; without it every wallet. Waits up to about 10 seconds: '
                + "`results` [{label, status 'ok' | 'partial' | 'failed', code, coins}] and `still_reading` for what "
                + "takes longer. A 'partial' read keeps the previous balances (a short read is not a loss): say so.",
            input_schema: {
                type: 'object',
                properties: { label: { type: 'string', description: 'One account; absent = every wallet.' } },
            },
            detail: ({ label }) => (blank(label) ? 'all' : labelOf(label)),
            async run({ label }) {
                const s = await source();
                if (!reader)
                    return say({ error: 'wallets cannot be read here' });
                try {
                    let targets;
                    if (!blank(label)) {
                        const a = await s.accountByLabel(label);
                        if (a === null)
                            throw new PortfolioError('no_account', 'no account with that name', 'label');
                        if (a.kind !== 'wallet')
                            throw new PortfolioError('bad_label', 'a manual account is not read — it holds what they told', 'label');
                        targets = [a];
                    }
                    else {
                        targets = (await s.accounts()).filter((a) => a.kind === 'wallet');
                    }
                    const results = [];
                    const runs = targets.map((a) => reader.refresh(s, a.id).then((o) => { results.push(o); return o; }));
                    await within(Promise.all(runs), 10_000);
                    const finished = new Set(results.map((o) => o.label));
                    return say({
                        results: results.map(outcomeOut),
                        still_reading: targets.filter((a) => !finished.has(a.label)).map((a) => a.label),
                    });
                }
                catch (e) {
                    return refusal(e);
                }
            },
        },
        {
            name: 'portfolio_remove_holding',
            description: 'Delete the PLAN (and the note) of a coin, re-entry rule included — only when they ask to drop it; say '
                + 'the plan goes. It does not change what they hold: amounts belong to the accounts. `coin` (optional) '
                + 'when two coins share the symbol. Returns {removed, plan_deleted}.',
            input_schema: {
                type: 'object',
                properties: {
                    symbol: { type: 'string', description: 'The coin whose plan goes.' },
                    coin: { type: 'string', description: 'Its CoinGecko id, when two coins share the symbol.' },
                },
                required: ['symbol'],
            },
            detail: ({ symbol }) => symbolOf(symbol),
            async run({ symbol, coin }) {
                const s = await source();
                try {
                    const h = await oneCoin(s, symbol, coin);
                    if (h === null || h.virtual || !(await s.remove(h.symbol))) {
                        return say({ error: 'that coin has no plan in the portfolio', field: 'symbol' });
                    }
                    return say({ removed: h.symbol, plan_deleted: true });
                }
                catch (e) {
                    return refusal(e);
                }
            },
        },
        {
            name: 'portfolio_set_plan',
            description: 'Write their plan for a coin IN THEIR WORDS — what they chose (suggest freely before, when asked; '
                + 'write what they pick). Any coin: one they hold, or one they follow before buying (it is added as '
                + 'followed). Only the fields you pass change. "" clears a text; level 0 clears the level. The five '
                + 'answers, asked ONE at a time in this order when they want to write a plan (never in the hot moment '
                + 'before a trade): `thesis` — why they hold it, one sentence; `wrong_if` — what would change their '
                + 'mind: a fact, not a price; `level` — the price IN DOLLARS at which they admit being wrong, with '
                + "`level_close` '4h' or '1d', the close that counts (ask which, never assume one) — NEVER make a level "
                + 'up: a plan with none (a target allocation, a rebalancing rule) is left without one, and an '
                + "invented price reads as their stop on every page; `size_rule` — the "
                + 'most in one decision; `reentry_rule` — when they buy back after selling outside the plan. `coin` '
                + '(optional): the CoinGecko id when two coins share the symbol, or to pick a candidate. Texts up to '
                + '200 characters: longer is refused with `max` — shorten it WITH them. Returns `saved`: read back '
                + 'exactly what was stored.',
            input_schema: {
                type: 'object',
                properties: {
                    symbol: { type: 'string', description: 'The coin.' },
                    coin: { type: 'string', description: 'Its CoinGecko id, when needed.' },
                    thesis: { type: 'string', description: 'Why they hold it, one sentence; "" clears.' },
                    wrong_if: { type: 'string', description: 'A fact that would change their mind; "" clears.' },
                    level: { type: 'number', description: 'Dollars; 0 clears. Needs level_close.' },
                    level_close: { type: 'string', enum: ['4h', '1d'], description: "'4h' or '1d'." },
                    size_rule: { type: 'string', description: 'The most in one decision; "" clears.' },
                    reentry_rule: { type: 'string', description: 'When they buy back after selling outside the plan; "" clears.' },
                },
                required: ['symbol'],
            },
            detail: ({ symbol }) => symbolOf(symbol),
            async run(input) {
                const s = await source();
                const fields = [
                    ['thesis', 'thesis'], ['wrong_if', 'wrongIf'], ['level', 'level'], ['level_close', 'levelClose'],
                    ['size_rule', 'sizeRule'], ['reentry_rule', 'reentryRule'],
                ];
                const patch = {};
                for (const [wire, key] of fields) {
                    if (input[wire] !== undefined && input[wire] !== null)
                        patch[key] = input[wire];
                }
                try {
                    const row = await rowFor(s, input.symbol, input.coin);
                    const h = await s.setPlan(row.symbol, patch, { via: 'chat' });
                    return say({ saved: { symbol: h.symbol, coin: h.coinId, plan: planEcho(h) } });
                }
                catch (e) {
                    return refusal(e);
                }
            },
        },
        {
            name: 'portfolio_set_rules',
            description: 'Their rules for EVERY coin, in their words: `news_wait_min` — after news, how many minutes they '
                + 'wait before acting (0–1440); `rules` — anything else that holds for every coin (up to 300 '
                + 'characters). Only what you pass changes; "" clears `rules`. Returns `saved`.',
            input_schema: {
                type: 'object',
                properties: {
                    news_wait_min: { type: 'integer', description: 'Minutes to wait after news, 0–1440.' },
                    rules: { type: 'string', description: 'Anything else that holds for every coin; "" clears.' },
                },
            },
            detail: () => 'rules',
            async run({ news_wait_min, rules }) {
                const s = await source();
                const patch = {};
                if (news_wait_min !== undefined && news_wait_min !== null)
                    patch.newsWaitMin = news_wait_min;
                if (rules !== undefined && rules !== null)
                    patch.rules = rules;
                try {
                    const r = await s.setRules(patch);
                    return say({ saved: { news_wait_min: r.newsWaitMin, rules: r.rules } });
                }
                catch (e) {
                    return refusal(e);
                }
            },
        },
    ];
}
