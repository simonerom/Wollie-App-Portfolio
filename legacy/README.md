# Portfolio · standalone read-only preview

Review up to 30 holdings with cached EUR prices and quote times. Exclude missing prices from the subtotal.

Install the preview Wollie SDK with its pinned Docker image and run from this directory

    python -m wollie_sdk.mini_cli check .
    python -m wollie_sdk.mini_cli preview . --out preview.html

Only synthetic records are bundled. On an authorized host, the `holdings` collection is bound to the current account and installation. This preview has no write permission or access to the underlying database. It covers the first 30 results and reports if more are available.
