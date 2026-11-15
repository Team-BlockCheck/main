import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createTraceAllocator, withTrace, traceRpc, currentTraceId } from './experiment-trace.mjs';

async function directory(context) {
  const root = await mkdtemp(path.join(tmpdir(), 'blockcheck-trace-'));
  context.after(async () => {
    assert.equal(path.dirname(path.resolve(root)), path.resolve(tmpdir()));
    assert(path.basename(root).startsWith('blockcheck-trace-'));
    await rm(root, { recursive: true, force: true });
  });
  return root;
}

test('concurrent allocations are unique, ordered and persisted for the next server instance', async context => {
  const root = await directory(context);
  const allocate = createTraceAllocator(root);
  assert.deepEqual(await Promise.all(Array.from({ length: 8 }, () => allocate())),
    Array.from({ length: 8 }, (_, i) => `EXP-${String(i + 1).padStart(6, '0')}`));
  assert.equal(await createTraceAllocator(root)(), 'EXP-000009');
  assert.equal(JSON.parse(await readFile(path.join(root, 'experiment-sequence.json'), 'utf8')).lastIssued, 9);
});

test('existing trace history raises the floor instead of silently reusing execution IDs', async context => {
  const root = await directory(context);
  const allocate = createTraceAllocator(root, [{ id: 'legacy' }, { traceId: 'EXP-000032' }, { traceId: 'EXP-000010' }]);
  assert.equal(await allocate(), 'EXP-000033');
});

test('a corrupt or exhausted counter refuses allocation instead of restarting at one', async context => {
  const root = await directory(context);
  const file = path.join(root, 'experiment-sequence.json');
  const allocate = createTraceAllocator(root);
  for (const invalid of ['not json', '{}', '{"lastIssued":-1}', '{"lastIssued":"20"}']) {
    await writeFile(file, invalid);
    await assert.rejects(allocate());
  }
  await writeFile(file, JSON.stringify({ lastIssued: Number.MAX_SAFE_INTEGER }));
  await assert.rejects(allocate(), /ID/);
  await writeFile(file, JSON.stringify({ lastIssued: 40 }));
  assert.equal(await allocate(), 'EXP-000041');
});

test('parallel executions keep separate trace contexts and unique per-call RPC IDs', async () => {
  const events = { A: [], B: [] };
  const execute = (name, traceId) => withTrace(traceId, (step, data) => events[name].push({ step, data }), async () => {
    assert.equal(currentTraceId(), traceId);
    return Promise.all([1, 2].map(async index => traceRpc(name, `method${index}`, async rpcId => {
      await new Promise(resolve => setTimeout(resolve, index));
      assert.equal(currentTraceId(), traceId);
      return { txid: 'a'.repeat(64), rpcId };
    })));
  });
  const results = await Promise.all([execute('A', 'EXP-000001'), execute('B', 'EXP-000002')]);
  assert.equal(currentTraceId(), undefined);
  for (const [index, node] of ['A', 'B'].entries()) {
    const traceId = `EXP-${String(index + 1).padStart(6, '0')}`;
    assert.deepEqual(results[index].map(result => result.rpcId), [`${traceId}-RPC-0001`, `${traceId}-RPC-0002`]);
    assert.equal(events[node].length, 2);
    assert(events[node].every(event => event.step === 'rpc' && event.data.success && event.data.node === node && event.data.rpcId.startsWith(traceId)));
  }
});

test('RPC evidence retains useful result fields without storing wallet material or raw transactions', async () => {
  const events = [];
  await withTrace('EXP-000003', (step, data) => events.push({ step, data }), async () => {
    await traceRpc('A', 'walletprocesspsbt', async () => ({ complete: true, psbt: 'PRIVATE_MATERIAL', hex: 'PRIVATE_MATERIAL' }));
    await traceRpc('A', 'finalizepsbt', async () => 'PRIVATE_MATERIAL');
    await traceRpc('A', 'getrawmempool', async () => ['a'.repeat(64)]);
  });
  assert.equal(JSON.stringify(events).includes('PRIVATE_MATERIAL'), false);
  assert.deepEqual(events[0].data.resultSummary, { complete: true });
  assert.deepEqual(events[1].data.resultSummary, { type: 'string' });
  assert.deepEqual(events[2].data.resultSummary, { type: 'array', count: 1 });
});

test('RPC failure is linked to its execution and propagates the original error', async () => {
  const events = [];
  const error = new Error('Core rejected the transaction');
  await assert.rejects(withTrace('EXP-000004', (step, data) => events.push({ step, data }), () =>
    traceRpc('B', 'sendrawtransaction', async () => { throw error; })), candidate => candidate === error);
  assert.equal(events[0].data.rpcId, 'EXP-000004-RPC-0001');
  assert.equal(events[0].data.success, false);
  assert.equal(events[0].data.error, error.message);
  assert.equal(currentTraceId(), undefined);
});

test('background state polling has no execution context and retains ordinary JSON-RPC IDs', async () => {
  const result = await traceRpc('A', 'getblockchaininfo', async rpcId => {
    assert.equal(rpcId, 1);
    return { chain: 'regtest' };
  });
  assert.deepEqual(result, { chain: 'regtest' });
});
