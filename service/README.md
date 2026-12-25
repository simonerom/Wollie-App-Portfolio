# Portfolio service

This directory contains the server engine for the wallet tracker. Build and test it separately from the mini app using Node 22.13 or later. No private checkout, live data or account credentials are needed.

```sh
cd service
npm ci --ignore-scripts
npm test
npm run build
```

The public interface is in `index.js`. The service declares its supported operations and schema range in `contract.json`. Tests use synthetic data in memory. The build emits `dist/service.mjs` and `dist/release.json` with the version, service API, contract and SHA-256 digest. Commit the source and dependency lockfile. Changes to the contract or engine need a new reviewed release.

## Trust boundary

The server operator reviews and pins the engine separately from the installable mini app. It runs with server privileges and must only be distributed as part of a trusted server deployment. Installing a .wollie package cannot install or update this engine. Never include these files in the WebView package or send credentials to it.

The host provides authenticated access to owner-scoped storage, permissions, approvals and transport. The engine reuses the established wallet IDs and historical data schema. This repository does not provision infrastructure or perform a data migration when built. Third-party apps can use the authorized service operations through the published SDK.

## Data policy

The portable Python component in `policy.py` validates operations before the trusted host reads data or prepares a proposal. It accepts plain data and has no access to the database, transport or credentials. The host checks authorization and confirmation separately. Only the server operator can update these rules.

To test with Python 3.13 or later in a fresh virtual environment, run the following from this directory.

```sh
python -m pip install pydantic==2.13.4
python -m unittest -v test_policy test_adapter
```

The build also emits `dist/policy.py` and records its SHA-256 digest in the release metadata.


## Adapter

The reviewed server also binds `adapter.py` to its authorization, storage, transport and confirmation services. This privileged component has its own digest in the release manifest. Run the tests locally using the injected fixture. The web package cannot provide a binding, request a raw database handle or install Python code. See the [service build contract](https://github.com/simonerom/Wollie-SDK/blob/v0.6.0/ENGINES.md).

## Personal Blockscout access

On compatible Wollie servers and clients, open **Portfolio → App settings → Credentials → Blockscout**.
Obtain a [developer API key](https://dev.blockscout.com/) and use **Verify and save**.
Never paste an API key in chat or enter wallet secrets. Verification reads Ethereum
statistics without a wallet address. A failed check leaves the previous key in place.

The trusted host supplies a per-profile credential store. The mini app, chat and
scheduled tools have no operation that accepts or returns the key. Cloud uses the
family credential vault and its managed HTTPS relay. The self-hosted server uses
its local Portfolio vault. Removing a key keeps accounts, holdings and snapshots.

The [Blockscout API](https://docs.blockscout.com/devs/blockscout-api-responses-and-routes)
receives public addresses when reading balances or transaction pages on Ethereum,
Optimism, Polygon, Arbitrum and Base. Coverage and rate limits depend on your plan.
Price settings remain separate. Existing public reads remain available without
a key, subject to provider access. A missing history page means coverage is unknown.

A plan restriction (HTTP 402) on Base can trigger a read from the existing public
RPC. This balance check covers native currency and listed token contracts only.
It does not establish transaction history or erase previously known balances.
See [provider limits](https://docs.blockscout.com/rate-limits).

New personal CoinGecko keys use a separate self-hosted vault entry. Older keys
remain usable in place until their owner replaces or removes them. Removing or
replacing the key clears its old database field. Managed Cloud continues using
public pricing.
