# Portfolio for Wollie

[![Install Portfolio 0.2.2 in Wollie](https://simonerom.github.io/Wollie-releases/install/badge.svg)](https://simonerom.github.io/Wollie-releases/install/#simonerom/Wollie-App-Portfolio/0.2.2)

**Portfolio 0.2.2** brings balances, account history and personal plans together in Wollie. The interface is in Italian. The mini app uses [Wollie SDK 0.7.0](https://github.com/simonerom/Wollie-SDK/tree/v0.7.0) and the `mini/service-v1` contract.

## Install Portfolio 0.2.2

Use **Wollie build 200 or later** with a compatible HTTPS server running **0.7.13 or later** with the Portfolio service enabled. Keep the same server and profile you use for your existing portfolio. If your server runs an older release, use the built-in Portfolio until you update it.

1. Choose **Install in Wollie** above. If your browser stays on the installation page, choose **Open in Wollie**.
2. Check the version, the green **Verified by Wollie** badge and the permissions requested for your personal portfolio.
3. Confirm the installation. Open Portfolio to review your accounts and the latest available balances.

For manual installation, open **Apps → Discover → Install from GitHub**, enter `simonerom/Wollie-App-Portfolio` and select `0.2.2`.

[Release notes](https://github.com/simonerom/Wollie-App-Portfolio/releases/tag/v0.2.2) · [Download the signed package](https://github.com/simonerom/Wollie-App-Portfolio/releases/download/v0.2.2/app.wollie)

## What's new in 0.2.2

Ask Wollie about your holdings in chat. After review, the read-only `holdings` command uses the `assets` route for your profile. It returns the first page. Open Portfolio to browse every position.

Changing a transaction filter clears results from the previous search. Portfolio checks the date range before requesting movements and stops if a balance page repeats. This interface works with the reviewed 0.2.1 server component.

## Try it without an account

Use Python 3.11 or newer. From this directory, install the SDK in a virtual environment and build the preview.

~~~sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install https://github.com/simonerom/Wollie-SDK/archive/refs/tags/v0.7.0.zip
python -m unittest test_portfolio
mkdir -p dist
python -m wollie_sdk.mini_cli check .
python -m wollie_sdk.mini_cli pack . --out dist/app.wollie
python -m wollie_sdk.mini_cli preview . --out dist/Portfolio.html
~~~

Open `dist/Portfolio.html` in your browser. The demo contains fictional holdings in two wallets and one manual account. Choose **Conti → Riserva BTC → Transazioni → Cerca** to see a sample transaction. Under **Conto manuale**, select SOL to propose a new quantity. The preview only shows what would be submitted for review. It has no provider access and cannot approve a proposal.

## Supported features

- Change display currency in the overview and explore historical valuations, allocation, missing quotes, delayed balances, possible overlaps and watched assets. The selector applies to the current session.
- Open a coin to inspect its market information, contribution by account and personal plan. Search assets and accounts. Small positions remain included in the total.
- Review per-network balances and on-chain movements. The first date is inclusive and the second exclusive, both in UTC. Each query covers one network and category. Use the continuation button even when a filtered page is empty. A transfer alone does not establish a trade. Coverage depends on the network, account and provider.
- Propose a manual account, rename, balance, wallet refresh, watch, plan, small-position preference or rule change. Each proposal requires individual confirmation by the owner in Wollie. Refresh after an approval to read the saved result.
- Use the trusted **Full portfolio** button for wallet linking and address review, destructive removals, guided plans and personal price credentials where supported. Never type secrets or recovery phrases into the mini app. The service cannot sign or send transactions.

## Existing portfolios

Select the same profile and server as before. The reviewed permission covers the personal portfolio and all its accounts. There is no import, duplication or transfer between servers. Existing plans, hourly monitoring, chat commands and quotes use the same host service. Disabling the mini app retires outstanding proposals and leaves the original workspace and accounts intact.

Keep `legacy/` as the original read-only example. Upgrade via the same installation source. A local package and a GitHub release have separate identities. Inspect the requested permissions before accepting an unsigned development package.

## Development

Edit the readable files in `src/`. With Node 22, regenerate the front end and run the browser checks. Set CHROME to your Chrome executable.

~~~sh
npm install --no-save --no-package-lock esbuild@0.28.2 playwright-core
node build.cjs
python -m wollie_sdk.mini_cli preview . --out dist/test.html
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" node test_ui.cjs dist/test.html
~~~

Only `manifest.json`, `index.html` and `backend.js` enter the mini app. The tests and examples require no private host source or real financial information.


## Server component

This version requires client 200 or later, host 0.7.13 or later and service API 1, schema 1. The three-file mini app and the [reviewed service](service/README.md) build separately. Updating the mini app never replaces a server component. Existing connections, data and confirmation history stay with the same profile.
