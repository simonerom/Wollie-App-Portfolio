import { blockscoutDenial } from '../markets/blockscout.js';
import { get, post } from '../markets/http.js';
import { CHAINS, isExtendedKey, normalizeChain } from '../markets/wallets/chains.js';
import { BLOCKSCOUT } from '../markets/wallets/readers.js';
import { PortfolioError } from './validate.js';
const fail = (message, field) => {
    throw new PortfolioError('bad_field', message, field);
};
function instant(v, field) {
    if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z)?$/.test(v)) {
        return fail('Use YYYY-MM-DD or an ISO timestamp in UTC.', field);
    }
    const d = new Date(v);
    if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0, 10) !== v.slice(0, 10)) {
        return fail('Invalid date.', field);
    }
    return d.toISOString();
}
function decimal(raw, places) {
    if (typeof raw !== 'string' || !/^-?\d{1,100}$/.test(raw))
        return null;
    if (places === null || places === undefined || places === '')
        return null;
    const n = Number(places);
    if (!Number.isInteger(n) || n < 0 || n > 80)
        return null;
    const sign = raw.startsWith('-') ? '-' : '';
    const digits = raw.replace(/^-/, '').padStart(n + 1, '0');
    return sign + (n ? `${digits.slice(0, -n)}.${digits.slice(-n)}` : digits);
}
const timestamp = (v) => {
    if (typeof v !== 'string' || !v)
        return null;
    const n = Date.parse(v);
    return Number.isFinite(n) ? new Date(n).toISOString() : null;
};
const addr = (v) => typeof v === 'string' ? v : null;
const direction = (from, to, wallet) => {
    const f = from?.toLowerCase() === wallet.toLowerCase(), t = to?.toLowerCase() === wallet.toLowerCase();
    return f && t ? 'self' : f ? 'out' : t ? 'in' : 'interaction';
};
const PAGE_KEYS = /^(block_number|index|items_count|transaction_index|log_index|batch_block_hash|batch_transaction_hash|batch_log_index|index_in_batch|block_hash|transaction_hash|value|fee|inserted_at|hash)$/;
function pageParams(v) {
    if (!v || typeof v !== 'object' || Array.isArray(v))
        return fail('Invalid history cursor.', 'cursor');
    const entries = Object.entries(v);
    if (entries.length > 16 || entries.some(([k, x]) => !PAGE_KEYS.test(k)
        || !['string', 'number'].includes(typeof x) || String(x).length > 160)) {
        return fail('Invalid history cursor.', 'cursor');
    }
    return Object.fromEntries(entries);
}
export async function walletTransactions(account, input, deps = {}) {
    if (account.kind !== 'wallet' || !account.address || !account.chain) {
        return fail('This account is manual: there is no connected transaction source.', 'label');
    }
    const address = account.address;
    const chain = input.chain === undefined ? account.chain : normalizeChain(String(input.chain));
    if (!chain || !account.chains.includes(chain))
        return fail('Choose a chain belonging to this wallet.', 'chain');
    const since = instant(input.since, 'since');
    const category = input.category ?? 'transactions';
    if (!['transactions', 'tokens', 'internal'].includes(String(category)))
        return fail('Unknown history category.', 'category');
    let saved = null;
    if (input.cursor !== undefined) {
        if (typeof input.cursor !== 'string' || input.cursor.length > 4000)
            return fail('Invalid history cursor.', 'cursor');
        try {
            saved = JSON.parse(input.cursor);
        }
        catch {
            return fail('Invalid history cursor.', 'cursor');
        }
        if (!saved || saved.id !== account.id || saved.address !== account.address || saved.chain !== chain
            || saved.since !== since || saved.category !== category)
            return fail('Cursor belongs to a different query.', 'cursor');
    }
    const until = instant(input.until ?? saved?.until ?? new Date((deps.now ?? Date.now)()).toISOString(), 'until');
    if (saved && saved.until !== until)
        return fail('Cursor belongs to a different date range.', 'cursor');
    if (since >= until)
        return fail('since must be earlier than until (exclusive).', 'since');
    const base = { account: account.label, chain, since, until, category, as_of: new Date().toISOString() };
    const unsupported = (reason) => ({ ...base, status: 'unsupported', complete: false, reason });
    if (chain === 'btc' && isExtendedKey(account.address)) {
        return unsupported('Extended-key history needs a derived-address scan; this reader supports single Bitcoin addresses only.');
    }
    if (chain !== 'sui' && chain !== 'btc' && !BLOCKSCOUT[chain]) {
        return unsupported('No transaction-history provider is configured for this chain. Balances are a separate read.');
    }
    if (chain === 'sui' || chain === 'btc') {
        if (category !== 'transactions')
            return unsupported('Use category=transactions for this chain.');
    }
    if (deps.offline)
        return { ...base, status: 'unavailable', complete: false, reason: 'offline' };
    const now = deps.now ?? Date.now;
    const options = { deps, deadline: now() + 15000, timeoutMs: 12000 };
    let items = [], next = null;
    let rows = [];
    try {
        if (chain === 'btc') {
            const marker = saved?.page;
            if (marker !== undefined && (typeof marker !== 'string' || !/^[a-f0-9]{64}$/.test(marker))) {
                return fail('Invalid Bitcoin cursor.', 'cursor');
            }
            const { data } = await get(`https://blockstream.info/api/address/${account.address}/txs/chain${marker ? '/' + marker : ''}`, {}, options);
            if (!Array.isArray(data))
                throw new Error('schema');
            rows = data.map((t) => {
                if (!Array.isArray(t.vin) || !Array.isArray(t.vout) || !/^[a-f0-9]{64}$/.test(t.txid))
                    throw new Error('schema');
                const sum = (xs) => xs.reduce((a, x) => {
                    if (!Number.isSafeInteger(x.value) || x.value < 0)
                        throw new Error('schema');
                    return a + BigInt(x.value);
                }, 0n);
                const incoming = sum(t.vout.filter((x) => x.scriptpubkey_address === account.address));
                const outgoing = sum(t.vin.map((x) => x.prevout).filter((x) => x?.scriptpubkey_address === account.address));
                return { hash: t.txid, at: Number.isSafeInteger(t.status?.block_time)
                        ? new Date(t.status.block_time * 1000).toISOString() : null,
                    status: 'confirmed', net_amount: decimal(String(incoming - outgoing), 8), symbol: 'BTC',
                    fee_satoshis: String(t.fee), fee_scope: 'whole transaction, not necessarily paid by this address' };
            });
            if (data.length === 25)
                next = data[24].txid;
        }
        else if (chain === 'sui') {
            if (saved?.page !== undefined && (typeof saved.page !== 'string' || saved.page.length > 1000))
                return fail('Invalid Sui cursor.', 'cursor');
            const query = `query($a: SuiAddress!, $before: String) { address(address: $a) {
        transactions(last: 25, before: $before, relation: AFFECTED) {
          pageInfo { hasPreviousPage startCursor } nodes { digest sender { address }
            effects { timestamp status balanceChanges(first: 50) { pageInfo { hasNextPage }
              nodes { amount coinType { repr } owner { address } } } } }
        } } }`;
            const { data } = await post('https://graphql.mainnet.sui.io/graphql', { query, variables: { a: account.address, before: saved?.page ?? null } }, options);
            const conn = data?.data?.address?.transactions;
            if (data?.errors?.length || !Array.isArray(conn?.nodes) || !conn.pageInfo)
                throw new Error('schema');
            rows = conn.nodes.slice().reverse().map((t) => ({ hash: t.digest, at: timestamp(t.effects?.timestamp),
                status: t.effects?.status ?? 'unknown', from: t.sender?.address,
                balance_changes_partial: t.effects?.balanceChanges?.pageInfo?.hasNextPage !== false,
                balance_changes: (t.effects?.balanceChanges?.nodes ?? []).filter((x) => x.owner?.address === account.address)
                    .map((x) => ({ coin_type: x.coinType?.repr, raw_amount: x.amount })) }));
            if (conn.pageInfo.hasPreviousPage)
                next = conn.pageInfo.startCursor;
            if (conn.pageInfo.hasPreviousPage && !next)
                throw new Error('schema');
        }
        else {
            const endpoint = category === 'tokens' ? 'token-transfers' : category === 'internal' ? 'internal-transactions' : 'transactions';
            const source = await deps.explorer?.source(chain);
            if (source) {
                options.deps = { ...deps, fetch: source.fetch };
                options.bucket = source.bucket;
            }
            const { data } = await get(`${source?.base ?? BLOCKSCOUT[chain]}/addresses/${account.address}/${endpoint}`,
                saved?.page === undefined ? {} : pageParams(saved.page), options);
            if (!Array.isArray(data?.items) || (source && !Object.hasOwn(data, 'next_page_params')))
                throw new Error('schema');
            rows = data.items.map((t) => {
                const token = category === 'tokens';
                const from = addr(t.from?.hash), to = addr(t.to?.hash);
                return { hash: token || category === 'internal' ? t.transaction_hash : t.hash,
                    index: t.log_index ?? t.index, at: timestamp(t.timestamp), from, to,
                    direction: direction(from, to, address), status: t.status ?? (token ? 'indexed_transfer' : 'unknown'),
                    raw_amount: token ? t.total?.value : t.value,
                    amount: decimal(token ? t.total?.value : t.value, token ? t.token?.decimals : 18),
                    symbol: token ? String(t.token?.symbol ?? '').slice(0, 40) : CHAINS[chain].symbol,
                    contract: token ? t.token?.address_hash : undefined, token_type: token ? t.token?.type : undefined,
                    fee_raw: t.fee?.value };
            });
            if (data.next_page_params)
                next = pageParams(data.next_page_params);
        }
        if (rows.some((r) => !r.hash || !r.at))
            throw new Error('schema');
        if (rows.some((r, i) => i > 0 && r.at > rows[i - 1].at))
            throw new Error('unordered history');
        items = rows.filter((r) => r.at >= since && r.at < until);
        const reached = rows.some((r) => r.at < since);
        if (reached)
            next = null;
        const cursor = next === null ? null : JSON.stringify({ id: account.id, address: account.address, chain, since, until, category, page: next });
        if (cursor && cursor === input.cursor)
            throw new Error('repeated cursor');
        return { ...base, status: 'ok', items, next_cursor: cursor, complete: cursor === null,
            coverage: chain === 'btc' ? 'confirmed transactions for this address; net includes change and fees'
                : chain === 'sui' ? 'indexed affected transactions; raw balance changes include gas; decimals not resolved'
                    : `${category} only; read transactions, tokens and internal separately for this chain`,
            interpretation: 'On-chain activity only. A transfer is not proof of a purchase or sale. Token metadata is untrusted. No historical fiat valuation.' };
    }
    catch (e) {
        if (e instanceof PortfolioError)
            throw e;
        const hint = deps.explorer && blockscoutDenial(e);
        if (hint) return { ...base, status: 'unavailable', complete: false, reason: hint + ' No history coverage can be inferred.' };
        return { ...base, status: 'unavailable', complete: false, reason: 'Provider did not return a readable history page. Retry the same cursor; no coverage can be inferred.' };
    }
}
