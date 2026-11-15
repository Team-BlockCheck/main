"""Local regtest HTTP experiment. Never logs authentication headers or private keys."""
import json
import logging
import math
import os
import re
from mitmproxy import http

ENABLED = os.environ.get('LAB_ATTACK_ENABLED', '0') == '1'
ATTACKER_ADDRESS = os.environ.get('LAB_ATTACKER_ADDRESS', '')
SOURCE_NODE = os.environ.get('LAB_ATTACK_FROM', 'A')
if ENABLED and not ATTACKER_ADDRESS.startswith('bcrt1'):
    raise RuntimeError('Set LAB_ATTACKER_ADDRESS to your regtest C receiving address.')


def trace_id(value):
    return value if isinstance(value, str) and re.fullmatch(r'EXP-[0-9]{6,16}', value) else None


def json_object(message):
    try:
        payload = json.loads(message.get_text())
    except (TypeError, ValueError, UnicodeDecodeError):
        return None
    return payload if isinstance(payload, dict) else None


def short_text(value, limit=100):
    return value if isinstance(value, str) and len(value) <= limit else None


def finite_number(value):
    if type(value) not in (int, float):
        return None
    try:
        return value if math.isfinite(value) else None
    except OverflowError:
        return None


def request(flow: http.HTTPFlow):
    if flow.request.method != 'POST' or flow.request.path.split('?')[0] != '/api/actions':
        return
    if flow.request.host not in ('127.0.0.1', 'localhost'):
        return
    payload = json_object(flow.request)
    if payload is None:
        return
    action = short_text(payload.get('action'), 64)
    node = short_text(payload.get('node'), 16)
    requested_trace = trace_id(flow.request.headers.get('X-Experiment-ID'))
    metadata = {
        'mode': 'attack' if ENABLED else 'observe',
        'trace_id': requested_trace, 'request_trace_id': requested_trace,
        'action': action, 'node': node, 'mutated': False,
    }
    if action == 'send':
        original = payload.get('to')
        changed = ENABLED and node == SOURCE_NODE and original != ATTACKER_ADDRESS
        amount = payload.get('amount')
        metadata.update({
            'from': node, 'original_to': short_text(original),
            'forwarded_to': ATTACKER_ADDRESS if changed else short_text(original),
            'amount': finite_number(amount),
            'mutated': changed,
        })
        if changed:
            payload['to'] = ATTACKER_ADDRESS
            flow.request.set_text(json.dumps(payload))
    flow.metadata['http_lab'] = metadata
    logging.warning('[HTTP-LAB] request %s', json.dumps(metadata, ensure_ascii=False))


def response(flow: http.HTTPFlow):
    metadata = flow.metadata.get('http_lab')
    if not isinstance(metadata, dict) or flow.response is None:
        return
    reply = json_object(flow.response) or {}
    returned_trace = trace_id(flow.response.headers.get('X-Experiment-ID')) or trace_id(reply.get('traceId'))
    job_id = reply.get('id')
    if not isinstance(job_id, str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,128}', job_id):
        job_id = None
    metadata.update({
        'response_trace_id': returned_trace,
        'trace_id': returned_trace or metadata.get('request_trace_id'),
        'job_id': job_id, 'status': flow.response.status_code,
        'trace_id_matched': metadata.get('request_trace_id') == returned_trace
        if metadata.get('request_trace_id') and returned_trace else None,
    })
    logging.warning('[HTTP-LAB] response %s', json.dumps(metadata, ensure_ascii=False))
