"""Portable validation and presentation rules. No network, storage or account access."""
from typing import Annotated, Literal

from pydantic import ConfigDict, Field, ValidationError, create_model


class Rejected(ValueError):
    """Fixed public failure code. No user-provided field values."""


def check(ok, code="forbidden"):
    if not ok:
        raise Rejected(code)


RESOURCE = "holdings"
ACCOUNT = "personal"


def _schema(name, fields, optional=None):
    spec = {key: (t, ...) for key, t in fields.items()}
    spec.update({key: (t, None) for key, t in (optional or {}).items()})
    return create_model(name, __config__=ConfigDict(strict=True, extra="forbid"), **spec)


def _line(n, pattern=r"^[^\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]*$"):
    return Annotated[str, Field(max_length=n, pattern=pattern)]


Id = Annotated[int, Field(gt=0)]
Cursor = _line(32, r"^[a-f0-9]{32}$")
Date = _line(10, r"^\d{4}-\d\d-\d\d$")
Symbol = _line(15, r"^[A-Za-z0-9]+$")
Asset = {"symbol": _line(64), "coin": _line(256)}
Rev = _line(64)
Account = {"id": Id, "rev": Rev}
Label = _line(40)
_ManualTarget = _schema("ManualTarget", {
    **Account, "label": Label, **Asset, "prior": _line(256) | None, "amount": float | None,
})
_READS = {
    "assets": _schema("Assets", {}, {"cursor": Cursor}),
    "history": _schema("History", {"currency": Literal["usd", "eur", "btc"],
                                    "range": Literal["24h", "7d", "30d", "90d", "180d", "1y", "all"]}),
    "asset": _schema("Asset", Asset),
    "account": _schema("Account", {"id": Id}, {"offset": Annotated[int, Field(ge=0, le=5000)]}),
    "transactions": _schema("Transactions", {"id": Id, "since": Date, "until": Date,
        "chain": Literal["eth", "base", "polygon", "arb", "op", "btc", "sui", "sol", "iotex", "bsc"],
        "category": Literal["transactions", "tokens", "internal"]}, {"cursor": Cursor}),
}
_WRITES = {
    "add_account": _schema("NewManualAccount", {"label": Label}),
    "rename_account": _schema("Rename", {**Account, "label": Label}),
    "refresh_account": _schema("Refresh", Account),
    "set_account_coin": _schema("ManualBalance", {**Account, "symbol": Symbol,
        "amount": _line(60, r"^[0-9]+([.,][0-9]+)?$")}),
    "follow_coin": _schema("Watch", {"symbol": Symbol}),
    "set_small": _schema("Small", {"hide": bool}),
    "set_rules": _schema("Rules", {"rev": Rev, "rules": _line(300), "news_wait_min": _line(4, r"^\d{0,4}$")}),
    "set_plan": _schema("Plan", {**Asset, "rev": Rev, "thesis": _line(200), "wrong_if": _line(200),
        "size_rule": _line(200), "reentry_rule": _line(200), "level": _line(50, r"^([0-9]+([.,][0-9]+)?)?$"),
        "level_close": Literal["4h", "1d"]}),
}
READS, WRITES = frozenset(_READS), frozenset(_WRITES)


def _values(schemas, op, body):
    check(type(body) is dict and type(op) is str and op in schemas)
    try:
        return schemas[op].model_validate(body).model_dump(exclude_unset=True)
    except ValidationError:
        raise Rejected("invalid_fields") from None


def read_args(operation, body):
    args = _values(_READS, operation, body)
    if operation == "transactions":
        check(args["since"] < args["until"])
    return args


def change(operation, body):
    return _values(_WRITES, operation, body)


def manual_target(target):
    try:
        return _ManualTarget.model_validate(target).model_dump()
    except ValidationError:
        raise Rejected("stale") from None


def number(value):
    return float(value.replace(",", ".") or "0")


_LABELS = {
    "add_account": ("Aggiungi conto manuale", "Add manual account"),
    "rename_account": ("Rinomina conto", "Rename account"),
    "refresh_account": ("Rileggi saldi pubblici", "Refresh public balances"),
    "set_account_coin": ("Imposta saldo manuale", "Set manual balance"),
    "follow_coin": ("Segui moneta", "Watch coin"), "set_plan": ("Aggiorna piano", "Update plan"),
    "set_small": ("Nascondi sotto 1 USD", "Hide below 1 USD"), "set_rules": ("Aggiorna regole", "Update rules"),
    "label": ("Nome", "Name"), "symbol": ("Moneta", "Asset"), "amount": ("Quantità", "Amount"),
    "rules": ("Regole", "Rules"), "news_wait_min": ("Attesa (min)", "Wait (min)"),
    "thesis": ("Tesi", "Thesis"), "wrong_if": ("Invalidazione", "Invalidation"),
    "level": ("Livello USD", "USD level"), "level_close": ("Chiusura", "Close"),
    "size_rule": ("Dimensione", "Sizing"), "reentry_rule": ("Rientro", "Re-entry"),
}


def summary(change, lang):
    i = 0 if lang == "it" else 1
    op, params, before = change["operation"], change["params"], change["before"]
    title = _LABELS[op][i]
    if "account" in before:
        title += " · " + before["account"]
    if "review" in params:
        title += " · " + params["review"]["coin"]
    if "symbol" in params:
        title += " · " + params["symbol"] + " · " + params["coin"]
    if "hide" in params:
        title += " · " + (("Sì", "Yes") if params["hide"] == "1" else ("No", "No"))[i]
    lines = [title]
    for k, v in change["input"].items():
        old = before.get(k)
        label = _LABELS[k][i]
        value = v or ("cancella", "clear")[i]
        if k == "amount" and number(v) == 0:
            value = ("rimuovi saldo", "remove balance")[i]
        if k != "amount" and ((old is not None and str(old) == v) or (old is None and not v)):
            continue
        lines.append(f"{label} · " + (f"{old} → " if old is not None else "") + value)
    lines.append(("Solo in Wollie. Nessun trasferimento di fondi.", "Wollie only. No funds will move.")[i])
    return "\n".join(lines)
