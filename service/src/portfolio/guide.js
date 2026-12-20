export function portfolioClaudeMd(prefix = '') {
    const p = prefix;
    return ('- **portfolio** — what they hold, account by account (wallets read from the chain, manual accounts '
        + `for an exchange), and their plan per coin. «quanto vale», «il mio portafoglio» = \`${p}holdings(symbols)\`. `
        + 'Quantities come ONLY from here: never quote a memory of them, never `remember` one; if it errors '
        + 'say so. A total that moved more than the market did counts something twice: check the accounts '
        + 'before explaining it with a purchase. The markets saved wallets are NOT the Portfolio: never add '
        + 'their total to it. '
        + `History = \`${p}transactions(label, since)\`; follow next_cursor; state coverage. A wallet they `
        + `own = \`${p}add_account(label, address)\` (a 0x… one: every EVM chain, one account); `
        + `\`${p}remove_account(label)\`, `
        + `\`${p}rename_account(label, new_label)\`. A wallet's amounts are never typed — after a trade out of `
        + `one, \`${p}refresh_accounts(label)\`. An amount on an exchange = \`${p}set_account_coin(label, symbol, amount)\` `
        + 'on its manual account, the NEW TOTAL (read first; say it back; a coin already in another account: '
        + `ask if it is the same). BEFORE A TRADE their plan is the coin's in \`${p}holdings(symbols)\` (none → `
        + 'the memory plan, per the markets guide) with their rules: quote it, compare, never add to it. A plan '
        + `(never in the hot moment): \`${p}set_plan(symbol, coin)\`, its five questions ONE at a time; `
        + `\`${p}remove_holding(symbol)\` drops a plan only when asked; \`${p}set_rules(news_wait_min, rules)\`. `
        + 'Suggest freely when asked, but a plan holds what THEY chose, in their words. If these limbs are not '
        + 'available to you, this person has no Portfolio: none of the above applies — `remember` and quote as usual.');
}
