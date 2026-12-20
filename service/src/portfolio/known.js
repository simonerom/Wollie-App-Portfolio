import { CG_ID } from '../markets/context.js';
const CG_NAMES = {
    bitcoin: 'Bitcoin', ethereum: 'Ethereum', solana: 'Solana', sui: 'Sui', nillion: 'Nillion',
    iotex: 'IoTeX', ripple: null, cardano: 'Cardano', dogecoin: 'Dogecoin', polkadot: 'Polkadot',
    litecoin: 'Litecoin', chainlink: 'Chainlink', 'avalanche-2': 'Avalanche',
    'the-open-network': 'Gram (prev. Toncoin)', tron: 'TRON', cosmos: 'Cosmos Hub', uniswap: 'Uniswap',
    arbitrum: 'Arbitrum', optimism: 'Optimism', binancecoin: null, aave: 'Aave', near: 'NEAR Protocol',
    'polygon-ecosystem-token': 'POL (ex-MATIC)', 'walrus-2': 'Walrus', deep: 'DeepBook',
};
const EXTRA = {
    USDT: { id: 'tether', name: 'Tether' },
    USDC: { id: 'usd-coin', name: null },
    SBUSDT: { id: 'sui-bridged-usdt-sui', name: 'Sui Bridged USDT (Sui)' },
    DAI: { id: 'dai', name: null },
    FDUSD: { id: 'first-digital-usd', name: 'First Digital USD' },
    USDE: { id: 'ethena-usde', name: 'Ethena USDe' },
    PYUSD: { id: 'paypal-usd', name: 'PayPal USD' },
    EURC: { id: 'euro-coin', name: null },
    WBTC: { id: 'wrapped-bitcoin', name: 'Wrapped Bitcoin' },
    WETH: { id: 'weth', name: null },
};
export const KNOWN = Object.freeze({
    ...Object.fromEntries(Object.entries(CG_ID).map(([sym, id]) => [sym, { id, name: CG_NAMES[id] ?? null }])),
    ...EXTRA,
});
export const STABLE_IDS = Object.freeze({
    tether: 'usd', 'usd-coin': 'usd', 'sui-bridged-usdt-sui': 'usd', dai: 'usd',
    'first-digital-usd': 'usd', 'ethena-usde': 'usd', 'paypal-usd': 'usd', 'euro-coin': 'eur',
});
export const NAMES = Object.freeze({
    ...Object.fromEntries(Object.entries(KNOWN).map(([sym, k]) => [k.id, sym])),
    bitcoin: 'BTC', xbt: 'BTC', ethereum: 'ETH', ether: 'ETH', solana: 'SOL', ripple: 'XRP',
    cardano: 'ADA', dogecoin: 'DOGE', polkadot: 'DOT', litecoin: 'LTC', chainlink: 'LINK',
    avalanche: 'AVAX', iotex: 'IOTX', nillion: 'NIL', toncoin: 'TON', tron: 'TRX', cosmos: 'ATOM',
    uniswap: 'UNI', arbitrum: 'ARB', optimism: 'OP', binancecoin: 'BNB', polygon: 'POL', matic: 'POL',
    walrus: 'WAL', deepbook: 'DEEP', tether: 'USDT', 'usd coin': 'USDC', 'usd-coin': 'USDC',
    'wrapped bitcoin': 'WBTC', 'wrapped-bitcoin': 'WBTC', 'sui bridged usdt': 'SBUSDT',
    'paypal usd': 'PYUSD', 'first digital usd': 'FDUSD', 'ethena usde': 'USDE', 'euro coin': 'EURC',
});
export function nameToSymbol(typed) {
    const key = typed.trim().toLowerCase().replace(/\s+/g, ' ');
    return Object.prototype.hasOwnProperty.call(NAMES, key) ? NAMES[key] : null;
}
export const COMMON_SYMBOLS = [
    'BTC', 'ETH', 'SOL', 'SUI', 'NIL', 'XRP', 'BNB', 'ADA', 'DOGE', 'LINK', 'AVAX', 'DOT',
    'USDT', 'USDC', 'SBUSDT', 'DAI', 'FDUSD', 'EURC',
];
