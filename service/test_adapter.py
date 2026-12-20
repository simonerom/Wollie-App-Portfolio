"""The adapter is tested without importing the server or using real connections."""
from types import SimpleNamespace
import unittest

import adapter
import policy


def check(value, code="forbidden"):
    if not value:
        raise PermissionError(code)


class AdapterTest(unittest.TestCase):
    def setUp(self):
        broker = SimpleNamespace(Refused=PermissionError, check=check, encode=None,
                                 call_policy=lambda rule, *args: rule(*args))
        host = SimpleNamespace(authz=SimpleNamespace(has_capability=lambda *_: False),
                               cloud_policy=SimpleNamespace(managed=lambda: False),
                               catalog=SimpleNamespace(enabled=lambda _: True), broker=broker,
                               db=None, identity=None, boxhost_client=None, services=None,
                               confirmations=None, actuators=None, digest=None)
        self.api = adapter.bind(host, policy)

    def test_identity(self):
        self.assertEqual(self.api.RESOURCE, policy.RESOURCE)
        self.assertEqual(self.api.WRITES, policy.WRITES)
        self.assertEqual(self.api.READS, policy.READS)

    def test_denied_profile_cannot_read_or_propose(self):
        self.assertEqual(self.api.choices(1), [])
        with self.assertRaises(PermissionError):
            self.api.read(1, 'other', 'assets', {})
        with self.assertRaises(PermissionError):
            self.api.propose(1, 'personal', 'add_account', {}, grant={})

    def test_hourly_uses_only_eligible_profiles(self):
        calls = []
        host = SimpleNamespace(maintenance=lambda route, body, timeout: calls.append(body["uid"]))
        active = SimpleNamespace(list_active_users=lambda: [{"id": 1}, {"id": 2}])
        auth = SimpleNamespace(has_capability=lambda uid, cap: uid == 2 and cap == "manage_portfolio")
        result = adapter.hourly(catalog=SimpleNamespace(enabled=lambda _: True), boxhost_client=host,
                                eligible_profiles=lambda: adapter.eligible(active, auth),
                                last={}, sleep=self.fail, log=None)
        self.assertEqual(calls, [2])
        self.assertEqual(result["done"], 1)
