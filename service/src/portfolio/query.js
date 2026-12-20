import { randomBytes } from 'node:crypto';
import { marketSymbol } from '../markets/coin.js';
import { enabledRanges, heroRange, heroSeries, readRange } from './history.js';
import { marketBlocks } from './market.js';
import { createQuotes } from './quotes.js';
import { within } from './reader.js';
import { takeSnapshot } from './snapshot.js';
import { isSmall } from './small.js';
import { usableKey } from './store.js';
import { coinForManual } from './tools.js';
import { walletTransactions } from './transactions.js';
import { readCur } from './validate.js';
import { valuate } from './valuation.js';
const pages = new Map();
const reviewQuotes = createQuotes({ offline: true });
function remember(uid, data) {
    const id = randomBytes(16).toString('hex');
    for (const [k, v] of pages)
        if (v.expires <= Date.now())
            pages.delete(k);
    while (pages.size >= 48)
        pages.delete(pages.keys().next().value);
    pages.set(id, { uid, expires: Date.now() + 180000, data });
    return id;
}
function assetKey(x) {
    return x.coinId ?? 'sym:' + x.symbol;
}
function asset(x) {
    const { symbol, name, quantity, stable, price, priceAt, value, saved, sharePct, answered, unpriced } = x;
    return {
        symbol,
        coinId: assetKey(x),
        name,
        quantity,
        stable,
        price,
        priceAt,
        value,
        saved,
        sharePct,
        answered,
        unpriced,
        small: isSmall(x),
    };
}
function page(uid, rows) {
    let n = 0, size = 0;
    for (const row of rows) {
        size += Buffer.byteLength(JSON.stringify(row)) + 1;
        if (n >= 80 || size > 40000)
            break;
        n++;
    }
    if (!n && rows.length)
        throw Error('Oversized position');
    return {
        items: rows.slice(0, n),
        next: n < rows.length ? remember(uid, { kind: 'assets', rows: rows.slice(n) }) : null,
    };
}
export async function portfolioQuery(deps, op, body) {
    const { uid, store, clock, quotes, reader } = deps;
    if (op === 'manual_target') {
        const account = await store.accountById(body.id);
        if (!account || account.kind !== 'manual' || account.updatedAt !== body.rev)
            return { error: 'stale' };
        const coin = await coinForManual(store, reviewQuotes, body.symbol, undefined, account.id);
        return (await store.reviewManual(account.id, coin.symbol, coin.coinId)) ?? { error: 'stale' };
    }
    const previous = typeof body.cursor === 'string' ? pages.get(body.cursor) : undefined;
    if (body.cursor !== undefined &&
        (!previous || previous.uid !== uid || previous.expires <= Date.now() || previous.data.kind !== op))
        throw Error('Expired page');
    if (op === 'assets' && previous?.data.kind === 'assets') {
        pages.delete(String(body.cursor));
        return page(uid, previous.data.rows);
    }
    if (op === 'history') {
        const cur = readCur(body.currency), range = readRange(body.range);
        if (!cur || !range)
            throw Error('Invalid period');
        const now = Date.parse(store.now());
        const rows = await store.snapshots('1970-01-01T00:00:00.000Z');
        const selected = heroRange(rows, range, cur, now);
        return {
            range: selected,
            available: [...enabledRanges(rows, now)],
            points: heroSeries(rows, selected, cur, now),
        };
    }
    if (op === 'transactions') {
        const account = await store.accountById(body.id);
        if (!account || account.kind !== 'wallet')
            throw Error('Wallet unavailable');
        const tx = await walletTransactions(account, {
            since: body.since,
            until: body.until,
            category: body.category,
            chain: body.chain,
            cursor: previous?.data.kind === 'transactions' ? previous.data.cursor : undefined,
        }, deps.history);
        if (tx.status !== 'ok' || !('items' in tx))
            return { status: tx.status, complete: false };
        const items = tx.items.map(({ at, hash, direction, status, amount, net_amount, symbol, balance_changes, balance_changes_partial, }) => ({
            at,
            hash,
            direction,
            status,
            amount,
            net_amount,
            symbol,
            balance_changes,
            balance_changes_partial,
        }));
        return {
            items,
            until: tx.until,
            status: tx.status,
            complete: tx.complete,
            next: tx.next_cursor ? remember(uid, { kind: 'transactions', cursor: tx.next_cursor }) : null,
        };
    }
    if (op !== 'assets' && op !== 'asset' && op !== 'account')
        throw Error('Invalid read');
    if (op === 'assets' && !deps.history.offline) {
        await within(reader.refreshStale(store, 75 * 60000), 2500);
    }
    const startedAt = Date.now();
    const rules = await store.rules();
    const v = await valuate(store, quotes, { clock, deadlineMs: 7500, key: usableKey(rules) });
    const all = [...v.coins, ...v.stables, ...v.watches];
    if (op === 'account') {
        const match = v.accounts.find((a) => a.account.id === body.id);
        if (!match)
            throw Error('Unknown account');
        const balances = (await store.balances()).filter((b) => b.accountId === body.id);
        const rows = balances.map(({ symbol, coinId, amount, byChain }) => ({ symbol, coinId, amount, byChain }));
        const offset = Number(body.offset ?? 0);
        return {
            items: rows.slice(offset, offset + 40),
            next: offset + 40 < rows.length ? offset + 40 : null,
            revision: match.account.updatedAt,
            readAt: match.account.readAt,
        };
    }
    if (op === 'asset') {
        const x = all.find((h) => h.symbol === body.symbol && assetKey(h) === body.coin);
        if (!x)
            throw Error('Unknown coin');
        let market = [];
        if (x.coinId && !x.stable && x.price && marketSymbol(x.symbol)) {
            const reading = await deps.market.ask(x.symbol, { force: false, floorMs: 60000 }).read();
            market = marketBlocks(deps.lang, clock, x.symbol, reading, x.price.usd, x.saved);
        }
        return {
            ...asset(x),
            plan: x.plan,
            note: x.note,
            inAccounts: x.inAccounts,
            market,
            distancePct: x.distancePct,
        };
    }
    if (!deps.history.offline) void takeSnapshot(store, quotes, { startedAt, deadlineMs: 7500, valuation: v }).catch(() => undefined);
    const accounts = v.accounts.map(({ account: a, value, unpriced, coins }) => ({
        id: a.id,
        label: a.label,
        kind: a.kind,
        chain: a.chain,
        chains: a.chains,
        status: a.status,
        readAt: a.readAt,
        triedAt: a.triedAt,
        updatedAt: a.updatedAt,
        unlisted: a.unlisted,
        dropped: a.dropped,
        coverage: a.coverage,
        reading: reader.reading(store).includes(a.id),
        value,
        unpriced,
        coins,
    }));
    return {
        ...page(uid, all.map(asset)),
        accounts,
        total: v.total,
        overlapCount: v.overlaps.length,
        stale: v.stale,
        asOf: v.asOf,
        balancesAsOf: v.balancesAsOf,
        stablePct: v.stablePct,
        rules: {
            currency: rules.displayCur ?? 'usd',
            hideSmall: rules.hideSmall,
            newsWaitMin: rules.newsWaitMin,
            text: rules.rules,
            revision: rules.updatedAt ?? 'none',
        },
    };
}
