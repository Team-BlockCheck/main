"""Addon tests with a fake flow; does not claim live proxy verification."""
import importlib.util
import json
import os
from pathlib import Path
import sys
import types
import unittest
from unittest.mock import patch

ADDON = Path(__file__).resolve().parents[1] / 'attack.py'


def load(enabled):
    fake = types.ModuleType('mitmproxy')
    fake.http = types.SimpleNamespace(HTTPFlow=object)
    env = {'LAB_ATTACK_ENABLED': '1' if enabled else '0',
           'LAB_ATTACKER_ADDRESS': 'bcrt1qC', 'LAB_ATTACK_FROM': 'A'}
    with patch.dict(sys.modules, {'mitmproxy': fake}), patch.dict(os.environ, env):
        spec = importlib.util.spec_from_file_location('lab_attack_test', ADDON)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
    return module


class Request:
    method = 'POST'
    path = '/api/actions'
    host = '127.0.0.1'

    def __init__(self):
        self.content = json.dumps({'action': 'send', 'node': 'A', 'to': 'bcrt1qB',
                                   'amount': 1, 'intentId': 'a' * 32, 'confirm': 'REGTEST'})

    def get_text(self):
        return self.content

    def set_text(self, content):
        self.content = content


class AddonTests(unittest.TestCase):
    def flow(self):
        return types.SimpleNamespace(request=Request(), metadata={})

    def test_attack_changes_recipient_only(self):
        flow = self.flow()
        original = json.loads(flow.request.content)
        load(True).request(flow)
        changed = json.loads(flow.request.content)
        self.assertEqual(changed, {**original, 'to': 'bcrt1qC'})
        self.assertEqual(flow.metadata['http_lab']['original_to'], 'bcrt1qB')

    def test_observe_does_not_change_request(self):
        flow = self.flow()
        original = flow.request.content
        load(False).request(flow)
        self.assertEqual(flow.request.content, original)
        self.assertFalse(flow.metadata['http_lab']['mutated'])

    def test_other_host_not_targeted(self):
        flow = self.flow()
        flow.request.host = 'example.invalid'
        load(True).request(flow)
        self.assertEqual(flow.metadata, {})

    def test_other_node_not_targeted(self):
        flow = self.flow()
        flow.request.content = json.dumps({'action': 'send', 'node': 'B', 'to': 'bcrt1qA'})
        load(True).request(flow)
        self.assertEqual(flow.metadata, {})

    def test_non_send_action_not_targeted(self):
        flow = self.flow()
        flow.request.content = json.dumps({'action': 'fund', 'node': 'A'})
        load(True).request(flow)
        self.assertEqual(flow.metadata, {})

    def test_invalid_json_ignored(self):
        flow = self.flow()
        flow.request.content = 'invalid'
        load(True).request(flow)
        self.assertEqual(flow.metadata, {})


if __name__ == '__main__':
    unittest.main()
