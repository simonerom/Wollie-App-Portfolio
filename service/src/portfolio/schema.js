export const SCHEMA = `
CREATE TABLE IF NOT EXISTS portfolio_holding (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id      INTEGER NOT NULL,
  -- As the person calls it, upper case ('SBUSDT'). The key: one row per coin per person.
  symbol        TEXT    NOT NULL,
  -- CoinGecko's id, resolved when the row is written; NULL = CoinGecko does not know it (yet).
  coin_id       TEXT,
  -- CoinGecko's name ('Nillion'); NULL when it is just the symbol again ('XRP', 'USDC').
  name          TEXT,
  -- 0 = none held and the plan stays: sold everything, or not bought yet.
  quantity      REAL    NOT NULL DEFAULT 0,
  -- Where they keep it: 'Binance + Ledger'.
  note          TEXT,
  -- The plan: five answers in their words, in the order they are asked.
  thesis        TEXT,
  wrong_if      TEXT,
  level         REAL,
  level_unit    TEXT,
  level_close   TEXT,
  size_rule     TEXT,
  reentry_rule  TEXT,
  -- Steps passed over in the guided flow, comma-separated: 'level,size_rule'.
  plan_skipped  TEXT,
  -- When a plan field last changed, and who typed it: 'app' | 'chat'.
  plan_at       TEXT,
  plan_via      TEXT,
  created_at    TEXT    NOT NULL,
  updated_at    TEXT    NOT NULL,
  UNIQUE(owner_id, symbol)
);

-- What holds for every coin: one row per person.
CREATE TABLE IF NOT EXISTS portfolio_rules (
  owner_id       INTEGER PRIMARY KEY,
  news_wait_min  INTEGER,
  rules          TEXT,
  -- Which currency the balance card is read in: 'usd' | 'eur' | 'btc', NULL = never chosen. NOT
  -- a rule — nobody is asked it, the brain is never offered it, and an emptied form cannot clear
  -- it; it is where a TAP on the balance is remembered. Added after this table shipped, so it is
  -- nullable with no default: that is the only shape the box's reconcile can add (see the
  -- header), and nobody has the module installed yet.
  display_cur    TEXT,
  -- Their own CoinGecko Demo key (quotes.ts), NULL = keyless. Like display_cur NOT a rule: never
  -- offered to the brain, never shown back whole, written only from the page. Added after the
  -- table shipped: nullable, no default, and grown where the table predates it (below).
  cg_key         TEXT,
  -- When CoinGecko last ACCEPTED that key (a /ping with it), NULL = never: until then the page
  -- says «saved, not yet tried» instead of «in use» (the price call takes a wrong key silently).
  cg_key_checked TEXT,
  -- Whether coins worth under a dollar are left out of the lists: 0 = shown, 1 or NULL = hidden
  -- (the default). Not a rule either — a view preference, like display_cur, never offered to the
  -- brain as a rule and never moving updated_at. Added after the table shipped: nullable, grown.
  hide_small     INTEGER,
  updated_at     TEXT    NOT NULL
);

-- The last price seen per coin. Public data, no owner.
CREATE TABLE IF NOT EXISTS portfolio_quote (
  coin_id     TEXT PRIMARY KEY,
  usd         REAL,
  eur         REAL,
  btc         REAL,
  -- CoinGecko's three 24h changes, in percent, one per currency asked for — the same call
  -- already returns all three (quotes.ts). NULL is «no change known», NEVER 0: a row saved by a
  -- build before these columns existed has nothing here, and printing 0 would invent a flat day.
  -- ⚠ eur_24h and btc_24h arrived AFTER build 133 shipped, so they are nullable like every later
  -- column, and the store's init adds them to a table that predates them — the phone's CREATE
  -- TABLE IF NOT EXISTS above never does (see the header) and the box's reconcile only runs at
  -- CORE boot. (No back quotes in here: this is one template literal.)
  usd_24h     REAL,
  eur_24h     REAL,
  btc_24h     REAL,
  fetched_at  TEXT NOT NULL
);

-- WHERE THEY HOLD IT (docs/DESIGN_portfolio_accounts.md, 2026-09-24): an on-chain wallet read from
-- the chain, or a manual account whose amounts they type. What they hold of a coin is the sum over
-- these; portfolio_holding.quantity is no longer read.
CREATE TABLE IF NOT EXISTS portfolio_account (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id    INTEGER NOT NULL,
  -- 'wallet' | 'manual'.
  kind        TEXT    NOT NULL,
  label       TEXT    NOT NULL,
  label_lc    TEXT    NOT NULL,
  -- A wallet: btc | eth | sui | sol | iotex, the address as the chain writes it (an extended public
  -- key for a btc wallet read whole), and the same lower-cased where the chain ignores case — the
  -- key that stops one wallet being added twice.
  chain       TEXT,
  address     TEXT,
  address_key TEXT,
  -- THE READ THE BALANCES BELONG TO: a wallet's last WHOLE read, the constant 'manual' for a manual
  -- account. Readers join balance.seen_at = account.read_at, and a read becomes current with ONE
  -- update of this column (the Db seam has no transactions). NULL = nothing to show yet.
  read_at     TEXT,
  -- The last attempt: when, and how it went — 'ok' | 'partial' | 'failed', a code the page words
  -- in five languages, and an English detail for the limb (never an address).
  tried_at    TEXT,
  read_status TEXT,
  read_code   TEXT,
  read_note   TEXT,
  -- Tokens CoinGecko does not list (not counted), and listed ones past the per-wallet cap.
  unlisted    INTEGER,
  dropped     INTEGER,
  created_at  TEXT    NOT NULL,
  updated_at  TEXT    NOT NULL,
  -- A wallet read on more than its own chain (an EVM address is read on every EVM chain): per
  -- OTHER chain, JSON {chain: {ok, doubt, code}} — whether its amounts in the current read are a
  -- real read (ok), a first empty answer not yet believed (doubt), the last failure (code).
  -- NULL = none of them read yet. Added after the table shipped: nullable, grown.
  coverage    TEXT,
  UNIQUE(owner_id, label_lc),
  UNIQUE(owner_id, chain, address_key)
);

-- What an account holds, per coin, per read. coin_id is CoinGecko's, or 'sym:<SYMBOL>' for a
-- coin typed into a manual account that CoinGecko could not name (never priced).
CREATE TABLE IF NOT EXISTS portfolio_balance (
  owner_id    INTEGER NOT NULL,
  account_id  INTEGER NOT NULL,
  coin_id     TEXT    NOT NULL,
  symbol      TEXT,
  name        TEXT,
  amount      REAL    NOT NULL,
  seen_at     TEXT    NOT NULL,
  -- When this coin was first seen in this account: a saved price older than that is somebody
  -- else's (portfolio_quote has no owner).
  first_seen  TEXT    NOT NULL,
  -- Where the amount is, for a wallet read on several chains: JSON {chain: amount}, summing to
  -- amount. NULL = all of it on the account's own chain. Grown.
  by_chain    TEXT,
  PRIMARY KEY (account_id, coin_id, seen_at)
);

-- The balance once an hour, for the chart. complete = 0 is kept for the record and never drawn.
CREATE TABLE IF NOT EXISTS portfolio_snapshot (
  owner_id    INTEGER NOT NULL,
  at          TEXT    NOT NULL,
  usd         REAL,
  eur         REAL,
  btc         REAL,
  complete    INTEGER NOT NULL,
  note        TEXT,
  basis       TEXT,
  taken_at    TEXT    NOT NULL,
  -- What each part of basis was worth then: JSON {part: [usd, eur, btc]} — so the line can run
  -- across a change of the account set instead of starting again (history.ts bridged). A part is
  -- an account id (on its own chain), or '<id>.<chain>' for a wallet's other chains. Grown.
  parts       TEXT,
  UNIQUE(owner_id, at)
);

-- Things kept between runs that are not the person's: the contract-to-coin index (a day), and the
-- migration markers (never collected).
CREATE TABLE IF NOT EXISTS portfolio_cache (
  key         TEXT PRIMARY KEY,
  at          TEXT    NOT NULL,
  body        TEXT    NOT NULL
);
`;
export const GROWN_COLUMNS = {
    portfolio_rules: [
        { name: 'display_cur', ddl: 'display_cur TEXT' },
        { name: 'cg_key', ddl: 'cg_key TEXT' },
        { name: 'cg_key_checked', ddl: 'cg_key_checked TEXT' },
        { name: 'hide_small', ddl: 'hide_small INTEGER' },
    ],
    portfolio_quote: [
        { name: 'eur_24h', ddl: 'eur_24h REAL' },
        { name: 'btc_24h', ddl: 'btc_24h REAL' },
    ],
    portfolio_account: [{ name: 'coverage', ddl: 'coverage TEXT' }],
    portfolio_balance: [{ name: 'by_chain', ddl: 'by_chain TEXT' }],
    portfolio_snapshot: [{ name: 'parts', ddl: 'parts TEXT' }],
};
export const OWNED_TABLES = [
    'portfolio_holding', 'portfolio_rules', 'portfolio_quote',
    'portfolio_account', 'portfolio_balance', 'portfolio_snapshot', 'portfolio_cache',
];
