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
