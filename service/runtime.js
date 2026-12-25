import { blockscoutFor } from './src/markets/blockscout.js';
import { t as portfolioT } from './src/portfolio/copy.js';
import { portfolioClaudeMd } from './src/portfolio/guide.js';
import { createQuotes } from './src/portfolio/quotes.js';
import { createAccountReader, within } from './src/portfolio/reader.js';
import { SCHEMA as PORTFOLIO_SCHEMA } from './src/portfolio/schema.js';
import { takeSnapshot } from './src/portfolio/snapshot.js';
import { createPortfolioStore } from './src/portfolio/store.js';
import { portfolioSurface } from './src/portfolio/surface.js';
import { portfolioModuleTools } from './src/portfolio/tools.js';
import { createPortfolioModule } from './src/portfolio/views.js';
import { portfolioQuery } from './src/portfolio/query.js';
export function createRuntime({ nowIso, ownerLang, managed, connected, portfolioFetch, blockscoutVault, priceVault, createCoinMarket, coinList, householdClock, never, once }) {
    function manualLabelFor(lang) {
        const w = portfolioT(lang, 'acct.manual');
        return w.charAt(0).toUpperCase() + w.slice(1);
    }
    function portfolioStoreFor(db, uid, lang = 'en') {
        const keyVault = managed() ? {
            async get() { return null; },
            async set() { throw new Error('Personal price keys are unavailable on this server.'); },
        } : priceVault ? {
            // Previous releases stored this key in portfolio_rules. Read it until the
            // owner replaces/removes it. The next explicit save clears that column.
            async get() {
                const value = await priceVault(uid, 'get');
                if (value !== null) return value;
                const legacy = await db.getFirstAsync('SELECT cg_key FROM portfolio_rules WHERE owner_id=?', [uid]);
                return legacy?.cg_key || null;
            },
            async set(key) {
                if (key === null) await priceVault(uid, 'delete');
                else await priceVault(uid, 'put', key);
            },
        } : undefined;
        return createPortfolioStore({ db, ownerId: uid, now: nowIso, schemaManaged: false,
            manualLabel: manualLabelFor(lang), keyVault });
    }
    async function portfolioKey(db, uid, caps) {
        if (managed())
            return null;
        if (!caps.has('manage_portfolio'))
            return null;
        const row = await db.getFirstAsync('SELECT cg_key, cg_key_checked FROM portfolio_rules WHERE owner_id = ?', [uid]).catch(() => null);
        if (!row?.cg_key_checked) return null;
        const key = ((priceVault ? await priceVault(uid, 'get').catch(() => null) : null) ?? row.cg_key ?? '').trim();
        return key && row?.cg_key_checked ? key : null;
    }
    function sharedCoinCache(db) {
        return {
            async get() {
                const r = await db.getFirstAsync("SELECT at, body FROM portfolio_cache WHERE key = 'coins'").catch(() => null);
                const at = r ? Date.parse(String(r.at)) : NaN;
                return r && Number.isFinite(at) ? { at, body: String(r.body) } : null;
            },
            async set(at, body) {
                await db.runAsync("INSERT INTO portfolio_cache (key, at, body) VALUES ('coins', ?, ?) "
                    + 'ON CONFLICT(key) DO UPDATE SET at=excluded.at, body=excluded.body', [new Date(at).toISOString(), body]).catch(() => undefined);
            },
        };
    }
    const OFFLINE = process.env.BUTLER_BOXHOST_OFFLINE === '1' || (managed() && !connected('portfolio'));
    const PORTFOLIO_NET = managed() ? { fetch: portfolioFetch } : undefined;
    const PORTFOLIO_QUOTES = createQuotes({ offline: OFFLINE, deps: PORTFOLIO_NET });
    const vault = OFFLINE ? undefined : blockscoutVault;
    const explorer = uid => blockscoutFor(vault, uid, PORTFOLIO_NET?.fetch);
    const PORTFOLIO_READER = createAccountReader({ coinList, offline: OFFLINE, explorer, ...PORTFOLIO_NET });
    const PORTFOLIO_MARKET = createCoinMarket({ offline: OFFLINE, deps: PORTFOLIO_NET });
    function portfolioLimbs(db, uid) {
        let zone = null;
        const source = once(async () => {
            zone = await householdClock(db, uid);
            return portfolioStoreFor(db, uid, await ownerLang(db, uid));
        });
        const clock = {
            today: () => (zone ? zone.today() : nowIso().slice(0, 10)),
            dayOf: (iso) => (zone ? zone.dayOf(iso) : iso.slice(0, 10)),
            timeOf: (iso) => (zone ? zone.timeOf(iso) : iso.slice(11, 16)),
        };
        return portfolioModuleTools(source, { prefix: '', quotes: PORTFOLIO_QUOTES, clock, reader: PORTFOLIO_READER,
            history: { offline: OFFLINE, explorer: explorer(uid), ...PORTFOLIO_NET } });
    }
    async function portfolioMini(db, uid, lang, op, input) {
        return portfolioQuery({ uid, lang, store: portfolioStoreFor(db, uid, lang), clock: await householdClock(db, uid),
            quotes: PORTFOLIO_QUOTES, reader: PORTFOLIO_READER, market: PORTFOLIO_MARKET,
            history: { offline: OFFLINE, explorer: explorer(uid), ...PORTFOLIO_NET } }, op, input);
    }
    const PORTFOLIO = {
        name: 'portfolio',
        capability: 'manage_portfolio',
        schema: PORTFOLIO_SCHEMA,
        forwarded: true,
        surface: lang => {
            const surface = portfolioSurface(lang, !!vault);
            if (managed())
                surface.actions = surface.actions.filter(a => !a.id.endsWith('_price_key'));
            return surface;
        },
        claudeMd: () => portfolioClaudeMd(''),
        limbs: () => portfolioModuleTools(never, { prefix: '', quotes: PORTFOLIO_QUOTES, reader: PORTFOLIO_READER }),
        async pages(db, who) {
            const clock = await householdClock(db, who.uid);
            const mod = createPortfolioModule({ store: portfolioStoreFor(db, who.uid, who.lang), quotes: PORTFOLIO_QUOTES,
                reader: PORTFOLIO_READER, market: PORTFOLIO_MARKET, host: 'box',
                lang: () => who.lang, clock, publicPricesOnly: managed(), explorer: explorer(who.uid) });
            return { view: (v, p) => mod.view(v, p), act: (a, i, p) => mod.act(a, i, p) };
        },
        tools: (db, uid) => portfolioLimbs(db, uid),
    };
    const HOURLY_STALE_MS = 45 * 60_000;
    const HOURLY_READ_BUDGET_MS = 60_000;
    const HOURLY_WAIT_MS = 90_000;
    const HOURLY_PRICES_MS = 10_000;
    function portfolioMaintenance(db) {
        return {
            async hourly(uid) {
                const receivedAt = Date.now();
                const store = portfolioStoreFor(db, uid, await ownerLang(db, uid));
                const accounts = await store.accounts();
                if (!accounts.length)
                    return { ok: true, skipped: 'no accounts' };
                const done = await within(PORTFOLIO_READER.refreshStale(store, HOURLY_STALE_MS, { budgetMs: HOURLY_READ_BUDGET_MS }), HOURLY_WAIT_MS);
                const reads = done !== null
                    ? done.map((o) => ({ label: o.label, status: String(o.status), code: o.code }))
                    : accounts.filter((a) => PORTFOLIO_READER.reading(store).includes(a.id))
                        .map((a) => ({ label: a.label, status: 'reading', code: null }));
                const snap = await takeSnapshot(store, PORTFOLIO_QUOTES, { startedAt: receivedAt, deadlineMs: HOURLY_PRICES_MS });
                return {
                    ok: true,
                    at: snap?.at ?? null,
                    complete: snap?.complete ?? false,
                    note: snap ? snap.note : 'no snapshot taken',
                    reads,
                };
            },
        };
    }
    return {
        permitsCloud(_path, body) {
            const action = String(body.action ?? '');
            return !action.endsWith('_price_key') && (!action.endsWith('_blockscout_key') || !!vault);
        },
        module: PORTFOLIO, portfolioKey, sharedCoinCache, portfolioStoreFor, offline: OFFLINE, routes: {
            '/modules/portfolio/mini': async ({ db, opts, body, who, HttpError, obj }) => {
                const w = who(body);
                if (!w.caps.has('manage_portfolio'))
                    throw new HttpError(403, 'needs manage_portfolio');
                return portfolioMini(db, w.uid, w.lang, String(body.operation), obj(body.input));
            },
            '/maintenance/portfolio/hourly': async ({ db, opts, body, who, HttpError, obj }) => {
                const raw = body.uid;
                const uid = typeof raw === 'number' || (typeof raw === 'string' && /^\d+$/.test(raw)) ? Number(raw) : NaN;
                if (!Number.isSafeInteger(uid) || uid <= 0)
                    throw new HttpError(400, 'uid required');
                return portfolioMaintenance(db).hourly(uid);
            },
        } };
}
