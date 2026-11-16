import importlib.util
import json
import os
import pathlib
import types
import unittest
from unittest.mock import patch


class TransportAddonTests(unittest.TestCase):
    def setUp(self):
        with patch.dict(os.environ, {'LAB3_ATTACKER_ADDRESS':'bcrt1qC', 'LAB_PORT':'8000', 'LAB_TLS_PORT':'8443'}):
            spec = importlib.util.spec_from_file_location('lab3_addon_test', pathlib.Path(__file__).parents[1] / 'transport-attack.py')
            self.addon = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(self.addon)

    def flow(self, **changes):
        request = types.SimpleNamespace(host='127.0.0.1', port=8000, method='POST', path='/api/transport-probe', scheme='http', headers={},
                                        text=json.dumps({'action':'send','node':'A','to':'bcrt1qB','amount':1}))
        request.__dict__.update(changes)
        request.get_text = lambda: request.text
        request.set_text = lambda text: setattr(request, 'text', text)
        return types.SimpleNamespace(request=request, metadata={})

    def test_only_recipient_is_changed_and_recorded(self):
        flow = self.flow()
        self.addon.request(flow)
        self.assertEqual(json.loads(flow.request.text), {'action':'send','node':'A','to':'bcrt1qC','amount':1})
        self.assertEqual(flow.metadata['lab3']['original_to'], 'bcrt1qB')

    def test_execution_id_and_case_are_preserved(self):
        flow = self.flow(headers={'X-Experiment-ID': 'EXP-000123', 'X-Transport-Case': 'http-proxy'})
        self.addon.request(flow)
        self.assertEqual(flow.metadata['lab3']['trace_id'], 'EXP-000123')
        self.assertEqual(flow.metadata['lab3']['case_id'], 'http-proxy')
        self.assertEqual(flow.request.headers['X-Experiment-ID'], 'EXP-000123')

    def test_invalid_trace_header_is_not_logged(self):
        flow = self.flow(headers={'X-Experiment-ID': 'untrusted\nvalue', 'X-Transport-Case': 'other'})
        self.addon.request(flow)
        self.assertIsNone(flow.metadata['lab3']['trace_id'])
        self.assertIsNone(flow.metadata['lab3']['case_id'])

    def test_other_targets_and_real_payment_endpoint_are_untouched(self):
        for change in [{'host':'example.com'}, {'port':9000}, {'method':'GET'}, {'path':'/api/actions'},
                       {'text':'invalid json'}, {'text':'[]'}]:
            flow = self.flow(**change)
            before = flow.request.text
            self.addon.request(flow)
            self.assertEqual(flow.request.text, before)
            self.assertFalse(flow.metadata)


if __name__ == '__main__':
    unittest.main()
