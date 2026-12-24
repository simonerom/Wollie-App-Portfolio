"""Exercise the application using only the published developer tools and simulated records."""
import unittest
from pathlib import Path
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from wollie_sdk.mini import Invalid, digest, fixture_for, pack, verify
from wollie_sdk.services import ServiceLab

ROOT = Path(__file__).parent


class Portfolio(unittest.TestCase):
    def setUp(self):
        self.key = Ed25519PrivateKey.generate()
        self.fixture = fixture_for(ROOT)
        self.owner = ("demo", "owner")
        self.host = ServiceLab("portfolio", self.key.public_key(), self.owner, self.fixture)
        self.raw = pack(ROOT, self.key)
        self.host.activate(self.raw, approved_digest=digest(self.raw))
        self.user = self.host.bind(self.owner)

    def test_release(self):
        payload = verify(self.raw, self.key.public_key())
        self.assertEqual(payload["manifest"]["service"], "portfolio")
        self.assertEqual(len(payload["manifest"]["reads"]), 5)
        self.assertEqual(payload["manifest"]["tools"]["holdings"]["route"], "assets")
        self.assertEqual(payload["manifest"]["tools"]["holdings"]["inputs"], [])
        self.assertEqual(len(self.user.actions("personal")), 8)
        for word in ("innerHTML", "fetch(", "cg_key", "next_cursor", "private_key"):
            self.assertNotIn(word, payload["frontend"])

    def test_demo_total(self):
        data = self.user.query("personal", "assets", {})
        for unit in ["eur", "usd", "btc"]:
            self.assertAlmostEqual(sum(a["value"][unit] for a in data["accounts"]), data["total"][unit])
        self.assertEqual(len(data["accounts"]), 3)
        with self.assertRaises(Invalid):
            self.user.query("another", "assets", {})

    def test_no_sending(self):
        result = self.user.propose_service("personal", "set_account_coin",
                                   {"id": 3, "symbol": "SOL", "rev": "demo", "amount": "7"})
        self.assertFalse(result["saved"])
        self.assertEqual(result["status"], "pending_confirmation")
        for action in ("trade", "transfer", "sign", "remove_account", "set_price_key"):
            with self.assertRaises(Invalid):
                self.user.propose_service("personal", action, {})
