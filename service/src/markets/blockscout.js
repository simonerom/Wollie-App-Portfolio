import { get, HttpError } from './http.js';

const networks = { eth: 1, polygon: 137, base: 8453, arb: 42161, op: 10 };
const origin = 'https://api.blockscout.com';

function valid(value) {
    return typeof value === 'string' && /^[a-zA-Z0-9._~-]{12,192}$/.test(value)
        && !/^(?:0x)?[a-f0-9]{64}$/i.test(value);
}

export function blockscoutDenial(error) {
    if (error instanceof HttpError && error.status === 402 && error.host === 'api.blockscout.com')
        return 'Blockscout plan does not include this network or operation.';
    if (error instanceof HttpError && [401, 403].includes(error.status)
        && /^(?:api|eth|polygon|base|arbitrum)\.blockscout\.com$|^explorer\.optimism\.io$/.test(error.host))
        return 'Blockscout access denied. Check Portfolio → Settings → Credentials → Blockscout on an updated client. Never paste a key in chat.';
    return null;
}

// Only the reviewed service can bind a profile. No key is accepted via page params or tools.
export function blockscoutFor(vault, uid, transport) {
    if (!vault) return undefined;
    const fetch = transport ?? globalThis.fetch;
    // Rate limits apply to one profile. The key must never be a cache identifier.
    const bucket = 'blockscout:' + uid;
    function authorized(key) {
        if (!valid(key)) throw Error('Invalid Blockscout credential');
        return async (url, init) => {
            const target = new URL(url);
            if (target.origin !== origin || target.username || target.password || target.hash || init.method || init.body
                || !/^\/(?:1\/api\/v2\/stats|(?:1|137|8453|42161|10)\/api\/v2\/addresses\/0x[a-fA-F0-9]{40}(?:\/(?:token-balances|transactions|token-transfers|internal-transactions))?)$/.test(target.pathname))
                throw Error('Invalid Blockscout route');
            try {
                const response = await fetch(url, { signal: init.signal, redirect: 'error',
                    headers: { authorization: 'Bearer ' + key, accept: 'application/json' } });
                // Do not propagate provider error bodies or parse errors, which may echo inputs.
                return { status: response.status, ok: response.ok, headers: response.headers,
                    json: async () => {
                        try { return await response.json(); }
                        catch { throw Error('Unreadable Blockscout response'); }
                    } };
            } catch { throw TypeError('Blockscout unavailable'); }
        };
    }
    return {
        configured: () => vault(uid, 'exists'),
        async save(value) {
            const key = typeof value === 'string' ? value.trim() : '';
            if (!valid(key)) return 'invalid';
            try {
                // Check the credential without disclosing any household address.
                const { data } = await get(origin + '/1/api/v2/stats', {}, {
                    bucket, deps: { fetch: authorized(key) }, deadline: Date.now() + 4500, timeoutMs: 4000,
                });
                if (!/^[1-9][0-9]*$/.test(String(data?.total_blocks))) return 'unavailable';
            } catch (e) {
                if (e instanceof HttpError && e.status === 401) return 'invalid';
                if (e instanceof HttpError && e.status === 429) return 'limited';
                return 'unavailable';
            }
            await vault(uid, 'put', key);
            return 'saved';
        },
        remove: () => vault(uid, 'delete'),
        async source(chain) {
            if (!Object.hasOwn(networks, chain)) return null;
            const key = await vault(uid, 'get');
            if (key === null) return null;
            return { bucket, base: origin + '/' + networks[chain] + '/api/v2', fetch: authorized(key) };
        },
    };
}
