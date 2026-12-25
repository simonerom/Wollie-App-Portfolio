import { HttpError, DeadlineError, get, post } from '../http.js';
import { CHAINS, CHAIN_LIST, deriveFromBranch, isExtendedKey, normalizeAddress, normalizeChain, parseExtended, suiType, } from './chains.js';
const BLOCKCHAIN_INFO = 'https://blockchain.info';
export const BLOCKSCOUT = {
    eth: 'https://eth.blockscout.com/api/v2',
    polygon: 'https://polygon.blockscout.com/api/v2',
    base: 'https://base.blockscout.com/api/v2',
    arb: 'https://arbitrum.blockscout.com/api/v2',
    op: 'https://explorer.optimism.io/api/v2',
};
export const EVM_BALANCE_RPC = {
    polygon: { url: 'https://polygon.drpc.org', chainId: 137 },
    base: { url: 'https://mainnet.base.org', chainId: 8453 },
    arb: { url: 'https://arb1.arbitrum.io/rpc', chainId: 42161 },
};
const BSC_RPC = 'https://bsc-dataseed.binance.org';
export const MULTICALL3 = '0xcA11bde05977b3631167028862bE2a173976CA11';
export const MULTICALL_BATCH = 300;
export const MULTICALL_MIN = 20;
const SUI_GRAPHQL = 'https://graphql.mainnet.sui.io/graphql';
const SOLANA_RPC = 'https://api.mainnet-beta.solana.com';
const IOTEX_RPC = 'https://babel-api.mainnet.iotex.io';
export const READ_TIMEOUT_MS = 12000;
export const ETH_TOKENS_TIMEOUT_MS = 40000;
export const BTC_GAP = 20;
export const BTC_MAX_ROUNDS = 25;
const SUI_METADATA_MAX = 40;
export const SOL_TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const SOL_TOKEN_2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
export class OfflineError extends Error {
    constructor(what = 'wallet reads') {
        super(`${what} are offline here`);
        this.name = 'OfflineError';
    }
}
export function readError(e) {
    if (e instanceof HttpError) {
        if (e.status === 403 && /(?:^|\.)(?:blockscout\.com|optimism\.io)$/.test(e.host)) {
            return 'block explorer blocked automatic requests';
        }
        if (e.status === 401 || e.status === 403)
            return 'market API key rejected';
        if (e.status === 429)
            return 'market service rate-limited — try again shortly';
        return `market service returned ${e.status}`;
    }
    if (e instanceof OfflineError)
        return e.message;
    if (e instanceof DeadlineError)
        return 'market service timed out';
    if (e instanceof Error) {
        if (e.name === 'AbortError')
            return 'market service timed out';
        if (e instanceof TypeError)
            return `market service unreachable: ${e.message}`;
        return `market lookup failed: ${e.message}`;
    }
    return 'market lookup failed';
}
const big = (v) => {
    try {
        return BigInt(String(v ?? '0').trim() || '0');
    }
    catch {
        return 0n;
    }
};
const round8 = (x) => Math.round(x * 1e8) / 1e8;
const amountOf = (raw, decimals) => round8(Number(raw) / 10 ** decimals);
async function readBtc(address, cx) {
    if (!isExtendedKey(address)) {
        const data = await cx.get(`${BLOCKCHAIN_INFO}/balance`, { active: address });
        const row = data?.[address] ?? Object.values(data ?? {})[0] ?? {};
        return { nativeRaw: big(row.final_balance), tokens: [], notes: [],
            extra: { addresses_used: Number(row.n_tx ?? 0) > 0 ? 1 : 0 } };
    }
    let sats = 0n;
    let scanned = 0;
    let used = 0;
    const { node, kind } = parseExtended(address);
    const branches = { 0: node.deriveChild(0), 1: node.deriveChild(1) };
    const active = new Map([[0, 0], [1, 0]]);
    for (let round = 0; active.size && round < BTC_MAX_ROUNDS; round += 1) {
        const batches = new Map();
        for (const [branch, start] of active) {
            batches.set(branch, await deriveFromBranch(branches[branch], kind, start, BTC_GAP));
        }
        const flat = [...batches.values()].flat();
        const data = await cx.get(`${BLOCKCHAIN_INFO}/balance`, { active: flat.join('|') });
        for (const [branch, list] of batches) {
            let anyUsed = false;
            for (const a of list) {
                const row = data?.[a] ?? {};
                sats += big(row.final_balance);
                if (Number(row.n_tx ?? 0) > 0) {
                    used += 1;
                    anyUsed = true;
                }
            }
            scanned += list.length;
            if (anyUsed)
                active.set(branch, active.get(branch) + BTC_GAP);
            else
                active.delete(branch);
        }
    }
    const notes = [];
    if (active.size)
        notes.push(`stopped after ${scanned} addresses — the wallet may hold more`);
    return { nativeRaw: sats, tokens: [], notes,
        extra: { addresses_scanned: scanned, addresses_used: used } };
}
const readBlockscout = (base) => async (address, cx) => {
    const source = await cx.explorer?.source(cx.chain);
    const prefix = source?.base ?? base;
    let info;
    try {
        info = await cx.get(`${prefix}/addresses/${address}`, {}, READ_TIMEOUT_MS, source);
    }
    catch (e) {
        if (!source && e instanceof HttpError && e.status === 404) {
            return { nativeRaw: 0n, tokens: [], notes: [], extra: {} };
        }
        throw e;
    }
    const extra = {};
    if (source && (typeof info?.coin_balance !== 'string' || !/^[0-9]+$/.test(info.coin_balance)))
        throw Error('Missing Blockscout balance');
    if (info?.ens_domain_name)
        extra.ens = info.ens_domain_name;
    const rows = await cx.get(`${prefix}/addresses/${address}/token-balances`, {}, ETH_TOKENS_TIMEOUT_MS, source);
    if (!Array.isArray(rows))
        throw new Error('unexpected token list from the explorer');
    const tokens = [];
    for (const it of rows) {
        const t = it?.token ?? {};
        if (t.type !== 'ERC-20')
            continue;
        const raw = big(it.value);
        if (raw <= 0n)
            continue;
        const dec = t.decimals;
        tokens.push({ contract: String(t.address_hash ?? t.address ?? '').toLowerCase(),
            symbol: t.symbol ?? null, name: t.name ?? null,
            decimals: dec == null || dec === '' ? null : Number(dec), raw });
    }
    return { nativeRaw: big(info?.coin_balance), tokens, notes: [], extra };
};
const SUI_NATIVE = suiType('0x2::sui::SUI');
async function gql(cx, query, variables = {}) {
    const d = await cx.post(SUI_GRAPHQL, { query, variables });
    if (d?.errors?.length)
        throw new Error(d.errors[0]?.message || 'GraphQL error');
    return d?.data ?? {};
}
async function readSui(address, cx) {
    const q = 'query($a: SuiAddress!, $after: String) { address(address: $a) { balances(first: 50, '
        + 'after: $after) { pageInfo { hasNextPage endCursor } nodes { coinType { repr } '
        + 'totalBalance } } } }';
    const balances = new Map();
    const notes = [];
    let after = null;
    for (let page = 0; page < 10; page += 1) {
        const d = await gql(cx, q, { a: address, after });
        const addr = d?.address;
        if (!addr)
            break;
        const conn = addr.balances ?? {};
        for (const n of conn.nodes ?? []) {
            const ct = suiType(n?.coinType?.repr ?? '');
            if (ct)
                balances.set(ct, (balances.get(ct) ?? 0n) + big(n?.totalBalance));
        }
        const info = conn.pageInfo ?? {};
        if (!info.hasNextPage)
            break;
        if (page === 9)
            notes.push(`stopped after ${balances.size} coin types — the address holds more`);
        after = info.endCursor ?? null;
    }
    const native = balances.get(SUI_NATIVE) ?? 0n;
    balances.delete(SUI_NATIVE);
    let wanted = [...balances].filter(([, raw]) => raw > 0n).map(([ct]) => ct);
    if (cx.listed && wanted.length) {
        let listed = null;
        try {
            listed = await cx.listed();
        }
        catch { }
        wanted = listed ? wanted.filter((ct) => listed.has('sui', ct)) : [];
    }
    wanted = wanted.slice(0, SUI_METADATA_MAX);
    const meta = new Map();
    if (wanted.length) {
        const fields = wanted.map((ct, i) => `c${i}: coinMetadata(coinType: ${JSON.stringify(ct)}) { decimals symbol name }`).join(' ');
        const d = await gql(cx, `{ ${fields} }`);
        wanted.forEach((ct, i) => { if (d?.[`c${i}`])
            meta.set(ct, d[`c${i}`]); });
    }
    const tokens = [];
    for (const [ct, raw] of balances) {
        if (raw <= 0n)
            continue;
        const m = meta.get(ct) ?? {};
        tokens.push({ contract: ct, symbol: m.symbol || ct.split('::').pop() || null, name: m.name ?? null,
            decimals: m.decimals ?? null, raw });
    }
    return { nativeRaw: native, tokens, notes, extra: {} };
}
async function rpc(cx, url, method, params) {
    const d = await cx.post(url, { jsonrpc: '2.0', id: 1, method, params });
    if (d?.error)
        throw new Error(String(d.error.message ?? JSON.stringify(d.error)));
    return d?.result;
}
async function readSol(address, cx) {
    const bal = await rpc(cx, SOLANA_RPC, 'getBalance', [address]);
    const lamports = big(typeof bal === 'object' && bal ? bal.value : bal);
    const byMint = new Map();
    const notes = [];
    for (const program of [SOL_TOKEN, SOL_TOKEN_2022]) {
        let res;
        try {
            res = await rpc(cx, SOLANA_RPC, 'getTokenAccountsByOwner', [address, { programId: program }, { encoding: 'jsonParsed' }]);
        }
        catch (e) {
            if (program === SOL_TOKEN)
                throw e;
            notes.push(`Token-2022 accounts not read: ${readError(e)}`);
            continue;
        }
        for (const acc of res?.value ?? []) {
            const info = acc?.account?.data?.parsed?.info ?? {};
            const mint = info.mint;
            const amt = info.tokenAmount ?? {};
            const raw = big(amt.amount);
            if (!mint || raw <= 0n)
                continue;
            const row = byMint.get(mint) ?? { contract: mint, symbol: null, name: null,
                decimals: amt.decimals ?? null, raw: 0n };
            row.raw += raw;
            byMint.set(mint, row);
        }
    }
    return { nativeRaw: lamports, tokens: [...byMint.values()], notes, extra: {} };
}
async function readIotex(address, cx) {
    const res = await rpc(cx, IOTEX_RPC, 'eth_getBalance', [address, 'latest']);
    return { nativeRaw: big(res ?? '0x0'), tokens: [], notes: [], extra: {} };
}
const hex64 = (h) => h.replace(/^0x/, '').toLowerCase().padStart(64, '0');
const uint = (n) => BigInt(n).toString(16).padStart(64, '0');
export function encodeAggregate3(calls) {
    const tuples = calls.map(({ target, data }) => {
        const d = data.replace(/^0x/, '');
        const len = d.length / 2;
        return hex64(target) + uint(1) + uint(96) + uint(len) + d.padEnd(Math.ceil(len / 32) * 64, '0');
    });
    const offsets = [];
    let at = calls.length * 32;
    for (const t of tuples) {
        offsets.push(uint(at));
        at += t.length / 2;
    }
    return `0x82ad56cb${uint(32)}${uint(calls.length)}${offsets.join('')}${tuples.join('')}`;
}
export function decodeAggregate3(result) {
    const h = String(result ?? '').replace(/^0x/, '');
    const word = (byte) => {
        const w = h.slice(byte * 2, byte * 2 + 64);
        if (w.length !== 64)
            throw new Error('short multicall answer');
        return BigInt(`0x${w}`);
    };
    const base = Number(word(0));
    const n = Number(word(base));
    if (!Number.isSafeInteger(n) || n < 0 || n > 10_000)
        throw new Error('bad multicall answer');
    const out = [];
    for (let i = 0; i < n; i += 1) {
        const off = base + 32 + Number(word(base + 32 + i * 32));
        const bytes = off + Number(word(off + 32));
        const len = Number(word(bytes));
        out.push({ ok: word(off) === 1n, data: h.slice((bytes + 32) * 2, (bytes + 32 + len) * 2) });
    }
    return out;
}
async function multicall(cx, rpcUrl, calls, block = 'latest') {
    const ask = async (part) => {
        let res;
        try {
            res = await rpc(cx, rpcUrl, 'eth_call', [{ to: MULTICALL3, data: encodeAggregate3(part) }, block]);
        }
        catch (e) {
            if (part.length <= MULTICALL_MIN || !(e instanceof Error) || e instanceof HttpError || e instanceof DeadlineError
                || e.name === 'AbortError' || e instanceof TypeError)
                throw e;
            const half = Math.ceil(part.length / 2);
            return [...await ask(part.slice(0, half)), ...await ask(part.slice(half))];
        }
        const got = decodeAggregate3(String(res ?? ''));
        if (got.length !== part.length)
            throw new Error('multicall answered a different number of calls');
        return got;
    };
    const out = [];
    for (let i = 0; i < calls.length; i += MULTICALL_BATCH)
        out.push(...await ask(calls.slice(i, i + MULTICALL_BATCH)));
    return out;
}
const BALANCE_OF = '0x70a08231';
const DECIMALS = '0x313ce567';
export const CONTROL_ADDRESS = '0x000000000000000000000000000000000000c0de';
async function readBsc(address, cx) {
    const nativeRaw = big(await rpc(cx, BSC_RPC, 'eth_getBalance', [address, 'latest']) ?? '0x0');
    const notes = [];
    let listed = null;
    try {
        listed = cx.listed ? await cx.listed() : null;
    }
    catch {
        listed = null;
    }
    if (!listed?.contracts || (listed.covers && !listed.covers('binance-smart-chain'))) {
        return { nativeRaw, tokens: [], notes: ['BNB Chain tokens not read: the coin list could not be had'], extra: {} };
    }
    const contracts = listed.contracts('binance-smart-chain').filter((c) => /^0x[0-9a-f]{40}$/.test(c));
    const balances = await multicall(cx, BSC_RPC, contracts.map((c) => ({ target: c, data: BALANCE_OF + hex64(address) })));
    const word = (r) => (r.ok && r.data.length >= 64 ? big(`0x${r.data.slice(0, 64)}`) : null);
    const held = contracts.map((c, i) => ({ contract: c, raw: word(balances[i]) ?? 0n })).filter((t) => t.raw > 0n);
    const asked = await multicall(cx, BSC_RPC, held.flatMap((t) => [
        { target: t.contract, data: DECIMALS }, { target: t.contract, data: BALANCE_OF + hex64(CONTROL_ADDRESS) }
    ]));
    const tokens = [];
    let odd = 0;
    held.forEach((t, i) => {
        const control = word(asked[2 * i + 1]);
        if (control !== null && control === t.raw)
            return;
        const d = word(asked[2 * i]);
        if (d === null || d > 36n) {
            odd += 1;
            return;
        }
        tokens.push({ contract: t.contract, symbol: null, name: null, decimals: Number(d), raw: t.raw });
    });
    if (odd)
        notes.push(`${odd} BNB Chain token(s) of unknown decimals left out`);
    return { nativeRaw, tokens, notes, extra: {} };
}
async function readEvmRpc(chain, address, cx) {
    const { url, chainId } = EVM_BALANCE_RPC[chain];
    const spec = CHAINS[chain];
    const platform = spec.platform;
    const quantity = (v) => {
        if (typeof v !== 'string' || !/^0x[0-9a-f]+$/i.test(v))
            throw new Error('invalid EVM node quantity');
        return BigInt(v);
    };
    if (quantity(await rpc(cx, url, 'eth_chainId', [])) !== BigInt(chainId)) {
        throw new Error('EVM node answered for the wrong chain');
    }
    const block = await rpc(cx, url, 'eth_blockNumber', []);
    quantity(block);
    const nativeRaw = quantity(await rpc(cx, url, 'eth_getBalance', [address, block]));
    const notes = [`${spec.name} public RPC fallback; ERC-20 coverage is CoinGecko-listed contracts only`];
    const extra = { source: 'public_rpc', block, token_coverage: 'listed_contracts' };
    let listed = null;
    try {
        listed = cx.listed ? await cx.listed() : null;
    }
    catch { }
    if (!listed?.contracts || (listed.covers && !listed.covers(platform))) {
        return { nativeRaw, tokens: [], notes: [...notes, `${spec.name} tokens not read: the coin list could not be had`], extra };
    }
    const all = [...new Set(listed.contracts(platform).map((c) => c.toLowerCase()))];
    const contracts = all.filter((c) => /^0x[0-9a-f]{40}$/.test(c)).slice(0, 10000);
    if (contracts.length !== all.length)
        notes.push(`${spec.name} tokens not read completely: invalid contracts or scan limit`);
    const balances = await multicall(cx, url, contracts.map((c) => ({ target: c, data: BALANCE_OF + hex64(address) })), block);
    const word = (r) => r.ok && /^[a-f0-9]{64}$/i.test(r.data) ? BigInt(`0x${r.data}`) : null;
    const failed = contracts.flatMap((_, i) => word(balances[i]) === null ? [i] : []);
    const absent = new Set();
    await Promise.all(failed.slice(0, 20).map(async (i) => {
        try {
            if (await rpc(cx, url, 'eth_getCode', [contracts[i], block]) === '0x')
                absent.add(i);
        }
        catch { }
    }));
    let missing = 0;
    const held = [];
    for (let i = 0; i < contracts.length; i += 1) {
        const raw = word(balances[i]);
        if (raw === null) {
            if (!absent.has(i))
                missing += 1;
            continue;
        }
        if (raw > 0n)
            held.push({ contract: contracts[i], raw });
    }
    const metadata = await multicall(cx, url, held.flatMap((t) => [
        { target: t.contract, data: DECIMALS }, { target: t.contract, data: BALANCE_OF + hex64(CONTROL_ADDRESS) },
    ]), block);
    const tokens = [];
    held.forEach((t, i) => {
        const decimals = word(metadata[i * 2]);
        const control = word(metadata[i * 2 + 1]);
        if (decimals === null || decimals > 36n || control === null) {
            missing += 1;
            return;
        }
        if (control === t.raw)
            return;
        tokens.push({ ...t, symbol: null, name: null, decimals: Number(decimals) });
    });
    if (missing)
        notes.push(`${spec.name} tokens not read completely: ${missing} contract balance or metadata call(s) failed`);
    return { nativeRaw, tokens, notes, extra };
}
const explorerWithRpc = (chain) => async (address, cx) => {
    try {
        return await readBlockscout(BLOCKSCOUT[chain])(address, cx);
    }
    catch (e) {
        const inaccessible = e instanceof HttpError && (e.status === 401 || e.status === 403
            || (e.status === 402 && e.host === 'api.blockscout.com') || e.status === 429 || e.status >= 500)
            || e instanceof TypeError || e instanceof Error && e.name === 'AbortError';
        if (!inaccessible)
            throw e;
        try {
            return await readEvmRpc(chain, address, cx);
        }
        catch (fallback) {
            const specific = fallback instanceof Error && ['EVM node answered for the wrong chain', 'invalid EVM node quantity'].includes(fallback.message)
                ? fallback.message : 'public RPC fallback unavailable';
            throw new Error(`${readError(e)}; ${specific}`);
        }
    }
};
const READERS = {
    btc: readBtc, eth: readBlockscout(BLOCKSCOUT.eth), sui: readSui, sol: readSol, iotex: readIotex,
    polygon: explorerWithRpc('polygon'), bsc: readBsc, base: explorerWithRpc('base'),
    arb: explorerWithRpc('arb'), op: readBlockscout(BLOCKSCOUT.op),
};
export async function readWallet(chain, address, deps = {}) {
    const c = normalizeChain(chain);
    if (!c)
        throw new Error(`unknown chain '${chain}' — one of ${CHAIN_LIST}`);
    const addr = normalizeAddress(c, address);
    if (deps.offline)
        throw new OfflineError();
    const http = { fetch: deps.fetch, now: deps.now };
    const opts = (timeoutMs) => ({
        deps: http, timeoutMs, ...(deps.deadline !== undefined ? { deadline: deps.deadline } : {}),
    });
    const cx = {
        chain: c, explorer: deps.explorer,
        get: async (url, params = {}, timeoutMs = READ_TIMEOUT_MS, source) =>
            (await get(url, params, { ...opts(timeoutMs), bucket: source?.bucket, deps: { ...http, fetch: source?.fetch ?? http.fetch } })).data,
        post: async (url, body) => (await post(url, body, opts(READ_TIMEOUT_MS))).data,
        ...(deps.listed ? { listed: deps.listed } : {}),
    };
    const h = await READERS[c](addr, cx);
    const platform = CHAINS[c].platform;
    const tokens = platform ? h.tokens.map((t) => ({
        platform, contract: t.contract, symbol: t.symbol, name: t.name, decimals: t.decimals,
        amount: t.decimals == null ? null : amountOf(t.raw, t.decimals),
    })) : [];
    return {
        native: { amount: amountOf(h.nativeRaw, CHAINS[c].decimals) },
        tokens, notes: h.notes,
        ...(Object.keys(h.extra).length ? { extra: h.extra } : {}),
    };
}
