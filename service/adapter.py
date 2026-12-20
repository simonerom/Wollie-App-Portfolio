"""Portfolio service for a single authenticated profile. The host owns the seven existing tables."""
from datetime import datetime, timedelta, timezone
import json
import re
import time
from types import SimpleNamespace


def bind(host, policy):
    """Bind the reviewed service to a trusted server. No import-time registration."""
    authz = host.authz
    boxhost_client = host.boxhost_client
    catalog = host.catalog
    cloud_policy = host.cloud_policy
    db = host.db
    identity = host.identity
    actuators = host.actuators
    confirmations = host.confirmations
    services = host.services
    broker = host.broker
    digest = host.digest
    check, call_policy = broker.check, broker.call_policy
    encode = broker.encode

    RESOURCE, READS, WRITES, ACCOUNT = policy.RESOURCE, policy.READS, policy.WRITES, policy.ACCOUNT

    def _available(owner):
        return catalog.enabled("portfolio") and authz.has_capability(owner, "manage_portfolio")

    def allowed_writes(owner):
        if not _available(owner) or db.managed_reader:
            return frozenset()
        if cloud_policy.managed() and not cloud_policy.connected("portfolio"):
            return WRITES - {"refresh_account"}
        return WRITES

    def choices(owner):
        return [{"id": ACCOUNT, "name": "Portfolio"}] if _available(owner) else []

    def validate_target(owner, ref, operation, connection_id):
        return connection_id == ref == ACCOUNT and operation in allowed_writes(owner)

    def _context(owner):
        user = identity.get_user(owner)
        check(user and _available(owner), "revoked")
        return SimpleNamespace(uid=owner, lang=user.get("lang") or "en")

    def read(owner, ref, operation, body):
        check(ref == ACCOUNT, "revoked")
        args = call_policy(policy.read_args, operation, body)
        ctx = _context(owner)
        if operation == "transactions":
            check(not cloud_policy.managed() or cloud_policy.connected("portfolio"), "resource_unavailable")
        if operation in ("account", "transactions"):
            # A stale selection and an account belonging to another profile look identical.
            # Keep the host's own owner-scoped lookup as the final check at use time.
            with db.session() as conn:
                row = conn.execute("SELECT kind FROM portfolio_account WHERE owner_id=? AND id=?",
                                   (owner, args["id"])).fetchone()
            check(row and (operation == "account" or row["kind"] == "wallet"), "resource_unavailable")
        result = host.query(ctx, operation, args, timeout=35)
        check(type(result) is dict and "error" not in result, "resource_unavailable")
        return result

    def _manual_change(owner, args):
        """Ask the trusted resolver for the same coin the native action will edit."""
        check(policy.number(args["amount"]) <= 1e12)
        params = {k: args.pop(k) for k in ("id", "rev")}
        target = host.query(_context(owner), "manual_target", {**params, "symbol": args["symbol"]})
        check(type(target) is dict and "error" not in target, "stale")
        review = call_policy(policy.manual_target, target)
        check(review["id"] == params["id"] and review["rev"] == params["rev"], "stale")
        check(review["amount"] is not None or policy.number(args["amount"]) > 0, "stale")
        args.update(symbol=review["symbol"], amount=args["amount"].replace(",", "."))
        return {"operation": "set_account_coin", "params": {**params, "review": review}, "input": args,
                "before": {"account": review["label"], "amount": review["amount"] or 0}}

    def _prepare(owner, op, values):
        """Build the trusted target from current owner rows, never from a package-supplied label."""
        args = dict(values)
        if op == "set_account_coin":
            return _manual_change(owner, args)
        params = {}
        before = {}
        if "label" in args:
            check(args["label"].strip() and args["label"] == args["label"].strip())
        with db.session() as conn:
            if "id" in args:
                params = {k: args.pop(k) for k in ("id", "rev")}
                a = conn.execute("SELECT kind, label, updated_at FROM portfolio_account WHERE owner_id=? AND id=?",
                                 (owner, params["id"])).fetchone()
                check(a and a["updated_at"] == params["rev"], "stale")
                before["account"] = a["label"]
                if op == "refresh_account":
                    check(a["kind"] == "wallet")
            if op == "set_rules":
                params["rev"] = args.pop("rev")
                row = conn.execute("SELECT updated_at,rules,news_wait_min FROM portfolio_rules WHERE owner_id=?",
                                   (owner,)).fetchone()
                revision = row["updated_at"] if row and (row["news_wait_min"] is not None or row["rules"] is not None) else "none"
                check(params["rev"] == revision, "stale")
                check(int(args["news_wait_min"] or 0) <= 1440)
                before.update(rules=row and row["rules"], news_wait_min=row and row["news_wait_min"])
            if op == "set_plan":
                params = {k: args.pop(k) for k in ("symbol", "coin", "rev")}
                sym, coin = params["symbol"], params["coin"]
                check(re.fullmatch(r"[a-zA-Z0-9]{1,15}", sym) and policy.number(args["level"]) <= 1e9)
                args["level"] = args["level"].replace(",", ".")
                row = conn.execute("""SELECT coin_id,plan_at,thesis,wrong_if,level,level_close,size_rule,reentry_rule
                                      FROM portfolio_holding WHERE owner_id=? AND symbol=?""", (owner, sym)).fetchone()
                if row:
                    check((row["coin_id"] or "sym:" + sym) == coin, "stale")
                else:
                    check(coin and conn.execute("""SELECT 1 FROM portfolio_balance b JOIN portfolio_account a
                        ON a.owner_id=b.owner_id AND a.id=b.account_id AND b.seen_at=a.read_at
                        WHERE a.owner_id=? AND b.coin_id=? AND b.symbol=?""", (owner, coin, sym)).fetchone(), "stale")
                check(params["rev"] == ((row and row["plan_at"]) or "none"), "stale")
                before.update({k: row and row[k] for k in args})
            if op == "set_small":
                stored = conn.execute("SELECT hide_small FROM portfolio_rules WHERE owner_id=?", (owner,)).fetchone()
                before["hide"] = not stored or stored[0] != 0
                params["hide"] = "1" if args.pop("hide") else "0"
        return {"operation": op, "params": params, "input": args, "before": before}

    def propose(owner, ref, operation, body, *, grant):
        check(validate_target(owner, ref, operation, ACCOUNT), "revoked")
        ctx = _context(owner)
        values = call_policy(policy.change, operation, body)
        change = _prepare(owner, operation, values)
        payload = {"owner_id": owner, "values": values, "change": change}
        expiry = datetime.now(timezone.utc) + timedelta(minutes=15)
        services.attach(payload, grant, "portfolio", operation, ACCOUNT, policy.summary(change, ctx.lang), expiry.isoformat())
        token = confirmations.create(tool="portfolio", action_kind="portfolio_change", action=operation,
            target=ACCOUNT, payload=payload, human_summary="Portfolio", actions=["confirm","cancel"], owner_id=owner)
        return {"token": token, "state": "prepared", "queued_for_confirm": True}

    def _saved(owner, change, previous_attempt):
        """Check stored state after the single host call. Never repeat the write to resolve ambiguity."""
        op, params, fields = change["operation"], change["params"], change["input"]
        with db.session() as conn:
            def one(sql, *args):
                return conn.execute(sql, (owner, *args)).fetchone()

            if op == "add_account":
                return one("SELECT 1 FROM portfolio_account WHERE owner_id=? AND label=? AND kind='manual'",
                           fields["label"]) is not None
            if op == "rename_account":
                return one("SELECT 1 FROM portfolio_account WHERE owner_id=? AND id=? AND label=?",
                           params["id"], fields["label"]) is not None
            if op == "follow_coin":
                return one("SELECT 1 FROM portfolio_holding WHERE owner_id=? AND symbol=?",
                           fields["symbol"].upper()) is not None
            if op == "set_account_coin":
                review = params["review"]
                rows = conn.execute("""SELECT coin_id, amount FROM portfolio_balance
                    WHERE owner_id=? AND account_id=? AND seen_at='manual' AND coin_id IN (?,?)""",
                    (owner, params["id"], review["coin"], review["prior"]))
                amount = policy.number(fields["amount"])
                return dict(rows) == ({review["coin"]: amount} if amount else {})
            if op == "set_small":
                row = one("SELECT hide_small FROM portfolio_rules WHERE owner_id=?")
                return (not row or row[0] != 0) == (params["hide"] == "1")
            if op == "set_rules":
                row = one("SELECT rules, news_wait_min FROM portfolio_rules WHERE owner_id=?")
                wait = fields["news_wait_min"]
                return tuple(row or (None, None)) == (fields["rules"].strip() or None, int(wait) if wait else None)
            if op == "set_plan":
                row = one("""SELECT thesis, wrong_if, size_rule, reentry_rule, level, level_close
                    FROM portfolio_holding WHERE owner_id=? AND symbol=?""", params["symbol"])
                level = policy.number(fields["level"]) or None
                expected = [fields[k].strip() or None for k in ("thesis", "wrong_if", "size_rule", "reentry_rule")]
                return row is not None and list(row) == [*expected, level, fields["level_close"] if level else None]
            if op == "refresh_account":
                # The native action starts an asynchronous wallet read. An acknowledgement is not a balance.
                deadline = time.monotonic() + 4
                while time.monotonic() < deadline:
                    row = one("SELECT tried_at,read_status FROM portfolio_account WHERE owner_id=? AND id=?",
                              params["id"])
                    if row and row[0] and row[0] != previous_attempt:
                        return row[1] == "ok"
                    time.sleep(0.2)
            return False

    def _confirm(payload, verb, decided_by):
        owner, grant = payload["owner_id"], payload["mini_grant"]
        check(verb == "confirm" and decided_by == f"app:{owner}" and grant["service"] == "portfolio")
        with db.session() as conn:
            rows = conn.execute("""SELECT payload FROM pending_confirmation WHERE tool='portfolio'
                AND action_kind='portfolio_change' AND owner_id=? AND state='resolving'
                AND resolution='confirm' AND decided_by=?""", (owner, decided_by))
            check(sum(json.loads(r[0]) == payload for r in rows) == 1, "stale")
        services.authorize(owner, grant)
        op = grant["operation"]
        values = call_policy(policy.change, op, payload["values"])
        check(grant["request_digest"] == digest(encode([grant["service"], grant["connection"], op, values])), "stale")
        change = _prepare(owner, op, values)
        check(change == payload["change"], "stale")
        previous = None
        if op == "refresh_account":
            with db.session() as conn:
                row = conn.execute("SELECT tried_at FROM portfolio_account WHERE owner_id=? AND id=?",
                                   (owner, change["params"]["id"])).fetchone()
                check(row, "stale")
                previous = row[0]
        services.authorize(owner, grant)
        ctx = _context(owner)
        uncertain = {"ok": False, "state": "unknown", "message": (
            "Esito non verificato. Controlla il Portafoglio prima di riprovare." if ctx.lang == "it"
            else "Outcome unverified. Check Portfolio before trying again.")}
        try:
            result = boxhost_client.action("portfolio", ctx, action=op,
                                           params=change["params"], input=change["input"])
            if result.get("ok") is not True:
                return {"ok": False, "message": result.get("message") or uncertain["message"]}
            if not _saved(owner, change, previous):
                return uncertain
            services.authorize(owner, grant)
        except (boxhost_client.HostError, OSError, PermissionError, ValueError):
            return uncertain
        return {"ok": True, "message": result.get("message") or "Portfolio"}

    def register_actuator():
        actuators.register_actuator(actuators.Actuator(tool="portfolio", action_kind="portfolio_change",
            confirm_fn=_confirm, cancel_fn=lambda *args: None, summarize=lambda p: "Portfolio",
            actions=["confirm","cancel"], go_verbs=frozenset({"confirm"}),
            is_success=lambda result: result.get("ok") is True, describe_result=lambda result: result["message"]))

    return SimpleNamespace(
        RESOURCE=RESOURCE,
        READS=READS,
        WRITES=WRITES,
        ACCOUNT=ACCOUNT,
        choices=choices,
        allowed_writes=allowed_writes,
        validate_target=validate_target,
        propose=propose,
        read=read,
        register_actuator=register_actuator,
    )


ROUTE = "/maintenance/portfolio/hourly"
TIMEOUT = 120.0
CAPABILITY = "manage_portfolio"

def _kind(exc: Exception) -> tuple[str, bool]:
    """(state, host_wide) for a failed call. HOST-WIDE — the next person would fail the same way,
    so the round stops: the host not running / not answering / timing out, a 404 (a bundle older
    than the route: it has no such route for anyone) and a 401 (a token that is not the host's).
    Anything else is this person's."""
    m = re.match(r"host said (\d{3})", str(exc))
    if m:
        code = int(m.group(1))
        return (f"http {code}", code in (401, 404))
    return ("down", True)


# How long a run that found the host not answering waits before its one retry.
STARTUP_WAIT_S = 20.0


def eligible(identity, authz) -> list[int]:
    return [int(u["id"]) for u in identity.list_active_users()
            if authz.has_capability(int(u["id"]), CAPABILITY)]


def hourly(*, catalog, boxhost_client, eligible_profiles, last, sleep, log) -> dict:
    """One round. Returns what happened — `{people, done, failed, stopped?}` — for a test or a
    manual run; the scheduler ignores it."""
    def _note(key: object, state: str, message: str) -> None:
        """Log `message` only when `key`'s state CHANGES — a failure when it begins (warning), the
        return to «ok» once (info). Steady states, good or bad, say nothing."""
        before = last.get(key)
        last[key] = state
        if state == before:
            return
        if state != "ok":
            log.warning("portfolio hourly: %s", message)
        elif before is not None:
            log.info("portfolio hourly: %s", message)

    if not catalog.enabled("portfolio"):
        return {"skipped": "app_unavailable"}

    out: dict = {"people": 0, "done": 0, "failed": 0}
    try:
        uids = eligible_profiles()
    except Exception as exc:  # noqa: BLE001 — a job never raises
        _note("people", "error", f"could not list who holds the Portfolio: {exc!r}")
        out["stopped"] = "people"
        return out
    _note("people", "ok", "the people who hold the Portfolio can be listed again")
    out["people"] = len(uids)
    # A person who left (deactivated, capability withdrawn) takes their remembered state along.
    for key in [k for k in last if isinstance(k, int) and k not in uids]:
        last.pop(key, None)

    for i, uid in enumerate(uids):
        try:
            try:
                boxhost_client.maintenance(ROUTE, {"uid": uid}, timeout=TIMEOUT)
            except boxhost_client.HostError as first:
                # A RUN THAT CAUGHT THE HOST STILL STARTING (a coalesced run fires as the scheduler
                # starts, before the Node host is up): one more try after a short wait, before the
                # hour is given up for everybody (review, 2026-09-24).
                if i != 0 or _kind(first)[0] != "down":
                    raise
                sleep(STARTUP_WAIT_S)
                boxhost_client.maintenance(ROUTE, {"uid": uid}, timeout=TIMEOUT)
        except Exception as exc:  # noqa: BLE001 — HostError, and anything else: never raised
            if isinstance(exc, boxhost_client.HostError):
                state, host_wide = _kind(exc)
            else:
                state, host_wide = (f"error {type(exc).__name__}", False)
            out["failed"] += 1
            if host_wide:
                _note("host", state, f"the module host did not run the hourly re-read ({exc}) — "
                                     f"no wallet re-read and no snapshot until it does")
                out["stopped"] = state
                break
            _note("host", "ok", "the module host runs the hourly re-read again")
            _note(uid, state, f"the hourly re-read failed for user {uid}: {exc}")
            continue
        out["done"] += 1
        _note("host", "ok", "the module host runs the hourly re-read again")
        _note(uid, "ok", f"the hourly re-read works again for user {uid}")
    return out
