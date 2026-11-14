import test from 'node:test';
import assert from 'node:assert/strict';
import { transactionEvidence, sameOutputs, balanceChanges, observeMempools } from './transfer-evidence.mjs';

const txid = 'c'.repeat(64);
const output = (n, address, value) => ({ n, value, scriptPubKey: { address } });
const decoded = () => ({
  txid,
  vout: [output(0, 'bcrt1q-actual-C', 0.75), output(1, 'bcrt1q-change-A', 2.24999859)],
});

test('recipient evidence comes from decoded outputs and keeps change separate from the payment', () => {
  const transaction = {
    ...decoded(),
    // Request-like values must never replace the actual output being inspected.
    address: 'bcrt1q-requested-B', amount: 1,
  };
  const proof = transactionEvidence(transaction, 1, 'confirmed-transaction');
  assert.equal(proof.txid, txid);
  assert.equal(proof.source, 'confirmed-transaction');
  assert.equal(proof.address, 'bcrt1q-actual-C');
  assert.equal(proof.amount, 0.75);
  assert.deepEqual(proof.outputs.filter(entry => entry.change), [
    { index: 1, address: 'bcrt1q-change-A', amount: 2.24999859, change: true },
  ]);
  assert.equal(proof.outputs[0].change, false);
  assert.equal(transaction.vout[0].scriptPubKey.address, 'bcrt1q-actual-C');
});

test('a single output without change remains a valid payment', () => {
  const proof = transactionEvidence({ txid, vout: [output(0, 'bcrt1q-B', 0.00001)] }, -1, 'finalized-transaction');
  assert.equal(proof.address, 'bcrt1q-B');
  assert.equal(proof.amount, 0.00001);
  assert.equal(proof.outputs.some(entry => entry.change), false);
});

test('missing decoded output fields cannot be filled from request values', () => {
  const transaction = decoded();
  transaction.address = 'bcrt1q-requested-B';
  transaction.amount = 1;
  delete transaction.vout[0].scriptPubKey.address;
  assert.throws(() => transactionEvidence(transaction, 1, 'confirmed-transaction'), /주소/);
});

test('unreadable, nonnumeric and ambiguous transaction outputs are rejected', () => {
  const cases = [
    [null, 1],
    [{ ...decoded(), txid: '' }, 1],
    [{ txid, vout: [] }, -1],
    [{ txid, vout: [output(0, 'B', 1), output(1, 'A', 2), output(2, 'C', 3)] }, 1],
    [{ txid, vout: [output(4, 'B', 1)] }, -1],
    [{ txid, vout: [output(0, '', 1)] }, -1],
    [{ txid, vout: [output(0, 'B', '1')] }, -1],
    [{ txid, vout: [output(0, 'B', Number.NaN)] }, -1],
    [{ txid, vout: [output(0, 'B', Number.POSITIVE_INFINITY)] }, -1],
    [{ txid, vout: [output(0, 'B', -1)] }, -1],
    [decoded(), -2],
    [decoded(), 2],
    [decoded(), 0.5],
    [decoded(), -1], // Two payees cannot be presented as one recipient.
    [{ txid, vout: [output(0, 'A', 1)] }, 0], // A change-only transaction has no payee.
  ];
  for (const [transaction, changePosition] of cases) {
    assert.throws(() => transactionEvidence(transaction, changePosition, 'confirmed-transaction'));
  }
});

test('output comparison detects a different recipient, a missing output and one satoshi of change', () => {
  const original = transactionEvidence(decoded(), 1, 'finalized-transaction').outputs;
  const redirected = structuredClone(original);
  redirected[0].address = 'bcrt1q-other-recipient';
  const reducedChange = structuredClone(original);
  reducedChange[1].amount -= 0.00000001;
  assert.equal(sameOutputs(original, structuredClone(original)), true);
  assert.equal(sameOutputs(original, redirected), false);
  assert.equal(sameOutputs(original, reducedChange), false);
  assert.equal(sameOutputs(original, original.slice(0, 1)), false);
});

test('unknown balance observations stay unknown while a real zero balance is preserved', () => {
  const changes = balanceChanges(
    [{ id: 'A', balance: 0 }, { id: 'B', balance: null }, { id: 'C', balance: 2 }],
    [{ id: 'A', balance: 0 }, { id: 'B', balance: 1 }, { id: 'C', balance: Number.NaN }],
  );
  assert.deepEqual(changes, [
    { node: 'A', before: 0, after: 0, delta: 0 },
    { node: 'B', before: null, after: 1, delta: null },
    { node: 'C', before: 2, after: null, delta: null },
  ]);
  assert.deepEqual(balanceChanges([], []).map(entry => entry.delta), [null, null, null]);
});

test('balance deltas retain one-satoshi changes without floating-point residue', () => {
  const changes = balanceChanges(
    [{ node: 'A', balance: 1.00000001 }, { node: 'B', balance: 0.2 }],
    [{ node: 'A', balance: 1 }, { node: 'B', balance: 0.3 }],
  );
  assert.equal(changes.find(entry => entry.node === 'A').delta, -0.00000001);
  assert.equal(changes.find(entry => entry.node === 'B').delta, 0.1);
  assert.equal(changes.find(entry => entry.node === 'C').delta, null);
});

test('mempool observation waits for B rather than accepting only the sender sighting', async context => {
  context.mock.method(Date, 'now', () => 1000);
  const counts = { A: 0, B: 0, C: 0 };
  const proof = await observeMempools(txid, ['A', 'B'], {
    timeoutMs: 100, intervalMs: 0,
    call: async (node, method) => {
      assert.equal(method, 'getrawmempool');
      counts[node]++;
      if (node === 'A' || (node === 'B' && counts.B > 1)) return [txid];
      return ['another-transaction'];
    },
  });
  assert.equal(proof.complete, true);
  assert.equal(proof.timedOut, false);
  assert.equal(counts.B, 2);
  assert.equal(proof.nodes.find(entry => entry.node === 'B').seen, true);
  assert.match(proof.nodes.find(entry => entry.node === 'B').firstSeenAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(proof.nodes.find(entry => entry.node === 'C').seen, false);
});

test('timeout distinguishes an absent transaction from failed or unreadable RPC observations', async () => {
  const proof = await observeMempools(txid, ['A', 'B'], {
    timeoutMs: 0,
    call: async (node, method) => {
      assert.equal(method, 'getrawmempool');
      if (node === 'B') throw new Error('Node B RPC unavailable');
      return node === 'A' ? [] : { unexpected: 'RPC shape' };
    },
  });
  assert.equal(proof.complete, false);
  assert.equal(proof.timedOut, true);
  const a = proof.nodes.find(entry => entry.node === 'A');
  const b = proof.nodes.find(entry => entry.node === 'B');
  const c = proof.nodes.find(entry => entry.node === 'C');
  assert.equal(a.seen, false);
  assert.equal(a.firstSeenAt, null);
  assert.equal(a.error, undefined);
  assert.equal(b.seen, null);
  assert.equal(b.error, 'Node B RPC unavailable');
  assert.equal(c.seen, null);
  assert.match(c.error, /조회 결과/);
  assert(proof.nodes.every(entry => typeof entry.checkedAt === 'string'));
});

test('an earlier positive sighting survives a later RPC failure or mempool removal', async context => {
  context.mock.method(Date, 'now', () => 1000);
  const counts = { A: 0, B: 0, C: 0 };
  const proof = await observeMempools(txid, ['A', 'B'], {
    timeoutMs: 100, intervalMs: 0,
    call: async node => {
      counts[node]++;
      if (node === 'A' && counts.A > 1) throw new Error('A disconnected after observation');
      if (node === 'B') return counts.B > 1 ? [txid] : [];
      if (node === 'C') return counts.C === 1 ? [txid] : [];
      return [txid];
    },
  });
  assert.equal(proof.complete, true);
  const a = proof.nodes.find(entry => entry.node === 'A');
  const c = proof.nodes.find(entry => entry.node === 'C');
  assert.equal(a.seen, true);
  assert.equal(a.error, 'A disconnected after observation');
  assert.equal(typeof a.firstSeenAt, 'string');
  assert.equal(c.seen, true);
  assert.equal(typeof c.firstSeenAt, 'string');
});
