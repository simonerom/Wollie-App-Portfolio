import { ripemd160 } from '@noble/hashes/legacy.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { base58, bech32, createBase58check } from '@scure/base';
import { HDKey } from '@scure/bip32';
export const CHAINS = {
    btc: { name: 'Bitcoin', coin: 'bitcoin', symbol: 'BTC', decimals: 8,
        accepts: 'an address (1…, 3…, bc1q…) or an extended public key (xpub / ypub / zpub)' },
    eth: { name: 'Ethereum', coin: 'ethereum', symbol: 'ETH', decimals: 18, platform: 'ethereum',
        accepts: 'a 0x… address (ERC-20 tokens included)' },
    sui: { name: 'Sui', coin: 'sui', symbol: 'SUI', decimals: 9, platform: 'sui',
        accepts: 'a 0x… Sui address (coins included)' },
    sol: { name: 'Solana', coin: 'solana', symbol: 'SOL', decimals: 9, platform: 'solana',
        accepts: 'a base58 address (SPL tokens included)' },
    iotex: { name: 'IoTeX', coin: 'iotex', symbol: 'IOTX', decimals: 18,
        accepts: 'an io1… or 0x… address (native IOTX only)' },
    polygon: { name: 'Polygon', coin: 'polygon-ecosystem-token', symbol: 'POL', decimals: 18, platform: 'polygon-pos',
        accepts: 'a 0x… address (tokens included)' },
    bsc: { name: 'BNB Chain', coin: 'binancecoin', symbol: 'BNB', decimals: 18, platform: 'binance-smart-chain',
        accepts: 'a 0x… address (tokens CoinGecko lists included)' },
    base: { name: 'Base', coin: 'ethereum', symbol: 'ETH', decimals: 18, platform: 'base',
        accepts: 'a 0x… address (tokens included)' },
    arb: { name: 'Arbitrum', coin: 'ethereum', symbol: 'ETH', decimals: 18, platform: 'arbitrum-one',
        accepts: 'a 0x… address (tokens included)' },
    op: { name: 'Optimism', coin: 'ethereum', symbol: 'ETH', decimals: 18, platform: 'optimistic-ethereum',
        accepts: 'a 0x… address (tokens included)' },
};
const CHAIN_ALIASES = {
    bitcoin: 'btc', ethereum: 'eth', erc20: 'eth', solana: 'sol', iotx: 'iotex',
    matic: 'polygon', pol: 'polygon', 'polygon-pos': 'polygon', 'polygon pos': 'polygon',
    bnb: 'bsc', 'bnb chain': 'bsc', bnbchain: 'bsc', 'bnb smart chain': 'bsc', 'binance-smart-chain': 'bsc',
    binance: 'bsc', bep20: 'bsc', arbitrum: 'arb', 'arbitrum one': 'arb', 'arbitrum-one': 'arb',
    optimism: 'op', 'op mainnet': 'op', 'optimistic-ethereum': 'op',
};
export const EVM_CHAINS = ['eth', 'polygon', 'bsc', 'base', 'arb', 'op', 'iotex'];
export function sameFormat(chain) {
    return EVM_CHAINS.includes(chain) ? [chain, ...EVM_CHAINS.filter((c) => c !== chain)] : [chain];
}
export const CHAIN_LIST = Object.keys(CHAINS).join(', ');
const RE_BTC_LEGACY = /^[13][1-9A-HJ-NP-Za-km-z]{25,34}$/;
const RE_BTC_BECH32 = /^bc1[02-9ac-hj-np-z]{11,87}$/;
const RE_HEX40 = /^0x[0-9a-fA-F]{40}$/;
const RE_SUI = /^0x[0-9a-fA-F]{1,64}$/;
const RE_BASE58_32 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const b58check = createBase58check(sha256);
const hash160 = (b) => ripemd160(sha256(b));
const EXT_KINDS = {
    xpub: { kind: 'p2pkh', versions: { public: 0x0488b21e, private: 0x0488ade4 } },
    ypub: { kind: 'p2sh-p2wpkh', versions: { public: 0x049d7cb2, private: 0x049d7878 } },
    zpub: { kind: 'p2wpkh', versions: { public: 0x04b24746, private: 0x04b2430c } },
};
let yieldNow = () => new Promise((r) => { setTimeout(r, 0); });
export function _setYield(fn) {
    yieldNow = fn ?? (() => new Promise((r) => { setTimeout(r, 0); }));
}
export function isExtendedKey(s) {
    const p = s.trim().slice(0, 4);
    return ['xpub', 'ypub', 'zpub', 'tpub', 'upub', 'vpub', 'xprv', 'yprv', 'zprv'].includes(p);
}
export function parseExtended(ext) {
    const s = ext.trim();
    const p = s.slice(0, 4);
    if (['tpub', 'upub', 'vpub'].includes(p))
        throw new Error('testnet keys are not supported');
    if (['xprv', 'yprv', 'zprv'].includes(p)) {
        throw new Error('that is a PRIVATE key — never share it; use the public one (xpub/zpub)');
    }
    const spec = EXT_KINDS[p];
    if (!spec)
        throw new Error('unknown extended key prefix (expected xpub, ypub or zpub)');
    let node;
    try {
        node = HDKey.fromExtendedKey(s, spec.versions);
    }
    catch (e) {
        const why = e instanceof Error && /checksum/i.test(e.message) ? 'bad checksum'
            : e instanceof Error ? e.message : 'bad key';
        throw new Error(`not a valid extended key (${why})`);
    }
    if (!node.publicKey)
        throw new Error('not a valid extended key');
    return { node, kind: spec.kind };
}
function addressOf(pub, kind) {
    const h = hash160(pub);
    if (kind === 'p2pkh')
        return b58check.encode(Uint8Array.from([0x00, ...h]));
    if (kind === 'p2sh-p2wpkh') {
        return b58check.encode(Uint8Array.from([0x05, ...hash160(Uint8Array.from([0x00, 0x14, ...h]))]));
    }
    return bech32.encode('bc', [0, ...bech32.toWords(h)]);
}
export function deriveAddresses(ext, chain, start, count) {
    const { node, kind } = parseExtended(ext);
    const branch = node.deriveChild(chain);
    const out = [];
    for (let i = start; out.length < count; i += 1) {
        try {
            const child = branch.deriveChild(i);
            if (child.publicKey)
                out.push(addressOf(child.publicKey, kind));
        }
        catch { }
    }
    return out;
}
export async function deriveFromBranch(branch, kind, start, count) {
    const out = [];
    for (let i = start; out.length < count; i += 1) {
        try {
            const child = branch.deriveChild(i);
            if (child.publicKey)
                out.push(addressOf(child.publicKey, kind));
        }
        catch { }
        if (out.length % 5 === 0)
            await yieldNow();
    }
    return out;
}
export function normalizeChain(chain) {
    let c = (chain || '').trim().toLowerCase();
    c = CHAIN_ALIASES[c] ?? c;
    return c in CHAINS ? c : null;
}
export function detectChain(address) {
    const a = address.trim();
    if (isExtendedKey(a) || RE_BTC_LEGACY.test(a) || RE_BTC_BECH32.test(a.toLowerCase()))
        return 'btc';
    if (a.toLowerCase().startsWith('io1'))
        return 'iotex';
    if (RE_HEX40.test(a))
        return null;
    if (a.includes('::') || (a.startsWith('0x') && RE_SUI.test(a) && a.length > 42))
        return 'sui';
    if (RE_BASE58_32.test(a))
        return 'sol';
    return null;
}
export function normalizeAddress(chain, address) {
    const a = address.trim();
    if (!a)
        throw new Error('empty address');
    if (chain === 'btc') {
        if (isExtendedKey(a)) {
            parseExtended(a);
            return a;
        }
        if (RE_BTC_BECH32.test(a.toLowerCase())) {
            if (a.toLowerCase().startsWith('bc1q')) {
                try {
                    bech32.decode(a.toLowerCase(), 90);
                }
                catch {
                    throw new Error('not a Bitcoin address (bad checksum)');
                }
            }
            return a.toLowerCase();
        }
        if (RE_BTC_LEGACY.test(a)) {
            try {
                b58check.decode(a);
            }
            catch {
                throw new Error('not a Bitcoin address (bad checksum)');
            }
            return a;
        }
        throw new Error('not a Bitcoin address or extended public key');
    }
    if (EVM_CHAINS.includes(chain)) {
        if (RE_HEX40.test(a))
            return a;
        if (chain === 'iotex' && a.toLowerCase().startsWith('io1')) {
            let raw;
            try {
                const d = bech32.decode(a.toLowerCase(), 90);
                if (d.prefix !== 'io')
                    throw new Error('prefix');
                raw = bech32.fromWords(d.words);
            }
            catch {
                throw new Error('not an IoTeX address (bad checksum)');
            }
            if (raw.length !== 20)
                throw new Error('not an IoTeX address');
            return `0x${Array.from(raw, (b) => b.toString(16).padStart(2, '0')).join('')}`;
        }
        const name = chain === 'eth' ? 'n Ethereum' : chain === 'iotex' ? 'n IoTeX' : ` ${CHAINS[chain].name}`;
        throw new Error(`not a${name} address (expected 0x + 40 hex digits)`);
    }
    if (chain === 'sui') {
        if (!RE_SUI.test(a))
            throw new Error('not a Sui address (expected 0x + up to 64 hex digits)');
        return `0x${a.slice(2).toLowerCase().padStart(64, '0')}`;
    }
    if (chain === 'sol') {
        if (!RE_BASE58_32.test(a))
            throw new Error('not a Solana address (expected 32–44 base58 characters)');
        let n = 0;
        try {
            n = base58.decode(a).length;
        }
        catch {
            n = 0;
        }
        if (n !== 32)
            throw new Error('not a Solana address (not a 32-byte key)');
        return a;
    }
    throw new Error(`unknown chain '${chain}'`);
}
export function shortAddress(address) {
    const a = address.trim();
    return a.length <= 20 ? a : `${a.slice(0, 8)}…${a.slice(-6)}`;
}
export function suiType(coinType) {
    const parts = coinType.trim().split('::');
    let pkg = parts[0].toLowerCase();
    if (pkg.startsWith('0x'))
        pkg = `0x${pkg.slice(2).padStart(64, '0')}`;
    return [pkg, ...parts.slice(1)].join('::');
}
export function contractKey(platform, contract) {
    const c = contract.trim();
    if (platform === 'sui')
        return suiType(c);
    if (platform === 'solana')
        return c;
    return c.toLowerCase();
}
