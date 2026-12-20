export class HttpError extends Error {
    status;
    host;
    body;
    retryAfterS;
    constructor(status, host, body = '', retryAfterS = null) {
        super(`${host} returned ${status}`);
        this.status = status;
        this.host = host;
        this.body = body;
        this.retryAfterS = retryAfterS;
        this.name = 'HttpError';
    }
}
export class DeadlineError extends Error {
    host;
    constructor(host) {
        super(`${host}: the call ran out of time`);
        this.host = host;
        this.name = 'DeadlineError';
    }
}
export class HostTimeoutError extends Error {
    host;
    timeoutMs;
    networkUp;
    constructor(host, timeoutMs, networkUp = false) {
        super(`${host} did not answer in ${timeoutMs / 1000} s`);
        this.host = host;
        this.timeoutMs = timeoutMs;
        this.networkUp = networkUp;
        this.name = 'AbortError';
    }
}
export const DEFAULT_TIMEOUT_MS = 12000;
const MAX_PER_HOST = 4;
const MAX_PENALTY_S = 300;
const MAX_BAN_S = 6 * 3600;
const hosts = new Map();
let answered = 0;
export function _resetHttp() {
    hosts.clear();
    answered = 0;
}
const hostOf = (url) => /^https?:\/\/([^/?#]+)/.exec(url)?.[1] ?? url;
function stateOf(host) {
    let s = hosts.get(host);
    if (!s) {
        s = { active: 0, waiting: [], penaltyUntil: 0 };
        hosts.set(host, s);
    }
    return s;
}
async function acquire(s, host, waitMs) {
    if (s.active < MAX_PER_HOST) {
        s.active += 1;
        return;
    }
    if (!(waitMs > 0))
        throw new DeadlineError(host);
    await new Promise((go, fail) => {
        const waiter = () => { clearTimeout(timer); go(); };
        const timer = setTimeout(() => {
            const i = s.waiting.indexOf(waiter);
            if (i >= 0)
                s.waiting.splice(i, 1);
            fail(new DeadlineError(host));
        }, Math.min(waitMs, 2 ** 31 - 1));
        s.waiting.push(waiter);
    });
}
function release(s) {
    const next = s.waiting.shift();
    if (next)
        next();
    else
        s.active -= 1;
}
export async function get(url, params = {}, opts = {}) {
    const pairs = Object.entries(params).filter(([, v]) => v !== undefined)
        .map(([k, v]) => [k, String(v)]);
    const q = new URLSearchParams(pairs).toString();
    return send(url, q ? `${url}?${q}` : url, opts.headers ? { headers: opts.headers } : {}, opts);
}
export async function post(url, body, opts = {}) {
    return send(url, url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(opts.headers ?? {}) },
        body: JSON.stringify(body),
    }, opts);
}
async function send(url, full, init, opts) {
    const now = opts.deps?.now ?? Date.now;
    const doFetch = (opts.deps?.fetch ?? globalThis.fetch);
    const host = hostOf(url);
    const s = stateOf(opts.bucket ?? host);
    const seen = answered;
    if (now() < s.penaltyUntil) {
        throw new HttpError(429, host, 'in penalty', Math.ceil((s.penaltyUntil - now()) / 1000));
    }
    await acquire(s, host, opts.deadline !== undefined ? opts.deadline - now() : DEFAULT_TIMEOUT_MS * 3);
    try {
        const own = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
        let budget = own;
        if (opts.deadline !== undefined)
            budget = Math.min(budget, opts.deadline - now());
        if (budget <= 0)
            throw new DeadlineError(host);
        if (now() < s.penaltyUntil)
            throw new HttpError(429, host, 'in penalty');
        const control = new AbortController();
        const timer = setTimeout(() => control.abort(), budget);
        let mine = 0;
        try {
            const r = await doFetch(full, { signal: control.signal, ...init });
            answered += 1;
            mine = 1;
            if (!r.ok) {
                let body = '';
                try {
                    body = ((await r.text?.()) ?? '').slice(0, 300);
                }
                catch { }
                const ra = num(r.headers?.get?.('retry-after'));
                if (r.status === 429 || r.status === 418) {
                    const ban = r.status === 418;
                    const wait = Math.min(ra !== null && ra > 0 ? ra : (ban ? 600 : 30), ban ? MAX_BAN_S : MAX_PENALTY_S);
                    s.penaltyUntil = Math.max(s.penaltyUntil, now() + wait * 1000);
                }
                throw new HttpError(r.status, host, body, ra);
            }
            const stamp = r.headers?.get?.('date');
            const serverNow = stamp ? Date.parse(stamp) : NaN;
            return { data: await r.json(), serverNow: Number.isFinite(serverNow) ? serverNow : null };
        }
        catch (e) {
            if (budget === own && control.signal.aborted && !(e instanceof HttpError)) {
                throw new HostTimeoutError(host, own, answered - mine > seen);
            }
            throw e;
        }
        finally {
            clearTimeout(timer);
        }
    }
    finally {
        release(s);
    }
}
export function num(v) {
    if (v === null || v === undefined || v === '' || typeof v === 'boolean')
        return null;
    if (typeof v !== 'number' && typeof v !== 'string')
        return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
}
export function friendly(e, what = 'market data') {
    if (e instanceof HttpError) {
        if (e.status === 451 || e.status === 403)
            return `${e.host} is not available from this network (${e.status})`;
        if (e.status === 429 || e.status === 418)
            return `${e.host} is rate-limiting this address — try again in a minute`;
        return `${e.host} returned ${e.status}`;
    }
    if (e instanceof DeadlineError)
        return `${what} did not arrive in time`;
    if (e instanceof Error) {
        if (e.name === 'AbortError')
            return `${what} timed out`;
        if (e instanceof TypeError)
            return `${what} is unreachable: ${e.message}`;
        return `${what} failed: ${e.message}`;
    }
    return `${what} failed`;
}
