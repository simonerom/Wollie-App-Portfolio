import json
from pathlib import Path
import unittest

import policy


class PolicyTest(unittest.TestCase):
    def test_contract(self):
        contract = json.loads(Path("contract.json").read_text())
        self.assertEqual(contract["resource"], policy.RESOURCE)
        self.assertEqual(set(contract["reads"]), policy.READS)
        self.assertEqual(set(contract["writes"]), policy.WRITES)

    def test_refuse_mutation_fields_and_unknown_account_scope(self):
        self.assertEqual(policy.change("add_account", {"label":"Example"}), {"label":"Example"})
        with self.assertRaises(policy.Rejected):
            policy.change("add_account", {"owner": 42, "label":"Example"})
        with self.assertRaises(policy.Rejected):
            policy.change("send", {"amount":"1"})

    def test_history_range(self):
        self.assertEqual(policy.read_args("history", {"currency":"eur","range":"24h"})["range"],"24h")
        with self.assertRaises(policy.Rejected):
            policy.read_args("history", {"currency":"eur","range":"5d"})
