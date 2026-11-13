import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { preparePostsign, mutatePostsign, verifyPostsign, publicPostsign } from './postsign.mjs';
import { parseTransaction, transactionId } from './encoding.mjs';

const hash160 = value => createHash('ripemd160').update(createHash('sha256').update(value).digest()).digest('hex');
const uint64 = amount => { const result = Buffer.alloc(8); result.writeBigUInt64LE(amount); return result; };
const clone = value => structuredClone(value);

// These transactions are real serializations with deliberately synthetic DER
// witnesses. RPC acceptance below is a mock, never cryptographic evidence.
function fixture({ hashType = 1 } = {}) {
  const addresses = { A: 'bcrt1q-test-change', B: 'bcrt1q-test-recipient', C: 'bcrt1q-test-replacement' };
  const scripts = { A: `0014${'44'.repeat(20)}`, B: `0014${'22'.repeat(20)}`, C: `0014${'33'.repeat(20)}` };
  const keys = [Buffer.from(`02${'11'.repeat(32)}`, 'hex'), Buffer.from(`03${'55'.repeat(32)}`, 'hex')];
  const signature = Buffer.from(`3006020101020101${hashType.toString(16).padStart(2, '0')}`, 'hex');
  const inputs = ['11', '22'].map((byte, i) => ({ txid: byte.repeat(32), vout: i, scriptSig: { hex: '' }, sequence: 0xfffffffe }));
  const raw = Buffer.concat([
    Buffer.from('02000000000102', 'hex'),
    ...inputs.map(input => {
      const index = Buffer.alloc(4); index.writeUInt32LE(input.vout);
      return Buffer.concat([Buffer.from(input.txid, 'hex').reverse(), index, Buffer.from('00feffffff', 'hex')]);
    }),
    Buffer.from('02', 'hex'), uint64(100000000n), Buffer.from(`16${scripts.B}`, 'hex'),
    uint64(99999000n), Buffer.from(`16${scripts.A}`, 'hex'),
    ...keys.map(key => Buffer.concat([Buffer.from([2, signature.length]), signature, Buffer.from([key.length]), key])),
    Buffer.alloc(4)
  ]).toString('hex');
  const psbt = {
    psbt_version: 0, tx: {
      version: 2, locktime: 0, vin: inputs,
      vout: [{ n: 0, value: 1, scriptPubKey: { address: addresses.B, hex: scripts.B } },
        { n: 1, value: 0.99999, scriptPubKey: { address: addresses.A, hex: scripts.A } }]
    },
    inputs: keys.map(key => ({ witness_utxo: { amount: 1, scriptPubKey: { hex: `0014${hash160(key)}`, type: 'witness_v0_keyhash' } } }))
  };
  const decodeRaw = hex => {
    const tx = parseTransaction(hex);
    return {
      txid: transactionId(hex), version: tx.version, locktime: tx.locktime,
      vin: tx.inputs.map(input => ({ txid: input.txid, vout: input.vout, sequence: input.sequence, scriptSig: { hex: input.scriptSig }, txinwitness: input.witness })),
      vout: tx.outputs.map((output, i) => ({ n: i, value: Number(output.value) / 1e8, scriptPubKey: { hex: output.script, address: addresses[Object.keys(scripts).find(key => scripts[key] === output.script)] } }))
    };
  };
  return { addresses, scripts, raw, psbt, decodeRaw };
}

function harness(options = {}) {
  const data = fixture(options), calls = [];
  let dryRun = 0;
  const deps = {
    guard: async () => { calls.push({ method: 'guard' }); if (options.guardError) throw new Error('Regtest required'); },
    receivingAddress: async node => { calls.push({ method: 'receivingAddress', node }); return data.addresses[node]; },
    address: async node => { calls.push({ method: 'address', node }); return data.addresses[node]; },
    rpc: async (node, method, params = [], wallet = false) => {
      calls.push({ node, method, params: clone(params), wallet });
      if (method === 'validateaddress') {
        const key = Object.keys(data.addresses).find(key => data.addresses[key] === params[0]);
        return { isvalid: true, iswitness: true, witness_version: 0, scriptPubKey: data.scripts[key] };
      }
      if (method === 'walletcreatefundedpsbt') return { psbt: 'fake-funded', fee: options.fee ?? 0.00001, changepos: options.changepos ?? 1 };
      if (method === 'decodepsbt') {
        const decoded = clone(data.psbt);
        if (options.transformPsbt) options.transformPsbt(decoded);
        return decoded;
      }
      if (method === 'walletprocesspsbt') return { complete: options.signComplete ?? true, psbt: 'fake-signed' };
      if (method === 'finalizepsbt') return { complete: true, hex: data.raw };
      if (method === 'decoderawtransaction') {
        const decoded = data.decodeRaw(params[0]);
        if (options.transformDecoded) options.transformDecoded(decoded);
        return decoded;
      }
      if (method === 'testmempoolaccept') {
        const answer = dryRun++ === 0
          ? (options.originalResult ?? { allowed: true, txid: transactionId(params[0][0]), vsize: 209, fees: { base: 0.00001 } })
          : (options.mutatedResult ?? { allowed: false, txid: transactionId(params[0][0]), 'reject-reason': 'mandatory-script-verify-flag-failed (Signature must be zero for failed CHECK(MULTI)SIG operation)' });
        return [clone(answer)];
      }
      throw new Error(`Unexpected RPC ${method}`);
    }
  };
  return { data, calls, deps };
}

test('mocked prepare signs a checked fixed A→B plan with explicit SIGHASH_ALL and no broadcast or input locks', async () => {
  const { data, deps, calls } = harness();
  const draft = await preparePostsign({ amount: 1 }, deps);
  assert.match(draft.id, /^[a-f0-9]{32}$/);
  assert(Number.isFinite(Date.parse(draft.createdAt)));
  assert.equal(draft.stage, 'prepared');
  assert.equal(draft.from, 'A'); assert.equal(draft.to, 'B'); assert.equal(draft.replacement, 'C');
  assert.equal(draft.original.hex, data.raw); assert.equal(draft.original.address, data.addresses.B);
  assert.equal(draft.original.txid, transactionId(data.raw)); assert.equal(draft.mutated, null);
  assert.equal(draft.fee, 0.00001); assert.equal(draft.change.position, 1);
  assert.equal(draft.broadcast, false); assert.equal(draft.outcome, null);
  assert.deepEqual(calls.find(call => call.method === 'walletcreatefundedpsbt').params,
    [[], [{ [data.addresses.B]: 1 }], 0, { fee_rate: 1, replaceable: false, lockUnspents: false, changeAddress: data.addresses.A }, true]);
  const signing = calls.find(call => call.method === 'walletprocesspsbt');
  assert.deepEqual(signing.params, ['fake-funded', true, 'ALL']); assert.equal(signing.wallet, true);
  assert.equal(calls.some(call => /sendrawtransaction|generatetoaddress|lockunspent|setnetworkactive|addnode|createwallet|loadwallet/.test(call.method)), false);
});

test('mocked mutation preserves every signature and all bytes outside the recipient script without re-signing', async () => {
  const { data, deps, calls } = harness();
  const prepared = await preparePostsign({ amount: 1 }, deps), before = clone(prepared);
  const mutated = await mutatePostsign(prepared, deps);
  assert.deepEqual(prepared, before);
  assert.equal(mutated.stage, 'mutated'); assert.equal(mutated.mutated.address, data.addresses.C);
  assert.notEqual(mutated.mutated.txid, mutated.original.txid); assert.equal(mutated.signaturesPreserved, true);
  const a = parseTransaction(mutated.original.hex), b = parseTransaction(mutated.mutated.hex);
  assert.deepEqual(a.inputs.map(i => i.witness), b.inputs.map(i => i.witness));
  assert.deepEqual(a.outputs.map(i => i.value), b.outputs.map(i => i.value));
  const bytes = Buffer.from(mutated.original.hex, 'hex'), changed = Buffer.from(mutated.mutated.hex, 'hex');
  assert.equal(bytes.length, changed.length);
  for (let i = 0; i < bytes.length; i++) if (i < a.outputs[0].scriptStart || i >= a.outputs[0].scriptEnd) assert.equal(bytes[i], changed[i]);
  assert.equal(b.outputs[0].script, data.scripts.C); assert.equal(b.outputs[1].script, data.scripts.A);
  assert.equal(calls.filter(call => call.method === 'walletprocesspsbt').length, 1);
  assert.equal(mutated.mutation.onlyRecipientScriptChanged, true); assert.equal(mutated.mutation.sighash, 'ALL');
});

test('mocked verification retains complete separate dry-run results and labels only script rejection as success', async () => {
  const { deps, calls } = harness();
  const changed = await mutatePostsign(await preparePostsign({ amount: 1 }, deps), deps);
  const result = await verifyPostsign(changed, deps);
  assert.equal(result.stage, 'verified'); assert.equal(result.outcome, 'signature-rejected');
  assert.equal(result.results.original.allowed, true); assert.equal(result.results.original.vsize, 209);
  assert.equal(result.results.mutated.allowed, false); assert.match(result.results.mutated['reject-reason'], /script-verify/);
  const tests = calls.filter(call => call.method === 'testmempoolaccept');
  assert.deepEqual(tests.map(call => call.params), [[[changed.original.hex]], [[changed.mutated.hex]]]);
  assert.equal(result.broadcast, false);
  assert.equal(calls.some(call => /sendrawtransaction|generate|lockunspent/.test(call.method)), false);
});

test('verification returns inconclusive evidence for bad baseline, conflicts, missing inputs, fee rejection or unexpected acceptance', async () => {
  const cases = [
    { originalResult: { allowed: false, 'reject-reason': 'missing-inputs' } },
    ...['txn-mempool-conflict', 'missing-inputs', 'min relay fee not met', 'non-mandatory-script-verify-flag (insufficient fee)'].map(reason => ({ mutatedResult: { allowed: false, 'reject-reason': reason, 'reject-details': 'full diagnostic details' } })),
    { mutatedResult: { allowed: true } }
  ];
  for (const options of cases) {
    const { deps } = harness(options);
    const result = await verifyPostsign(await mutatePostsign(await preparePostsign({ amount: 1 }, deps), deps), deps);
    assert.equal(result.outcome, 'inconclusive');
    assert.deepEqual(result.results.mutated, options.mutatedResult || result.results.mutated);
    if (options.originalResult) assert.deepEqual(result.results.original, options.originalResult);
  }
});

test('public projection strips internals and does not expose mutable references', async () => {
  const { deps } = harness();
  const draft = await preparePostsign({ amount: 1 }, deps), projection = publicPostsign(draft);
  assert.equal('_plan' in projection, false); assert.equal('_prevouts' in projection, false);
  projection.original.hex = 'changed'; assert.notEqual(draft.original.hex, projection.original.hex);
  assert.equal(publicPostsign(null), null);
});

test('invalid amount, non-regtest and incomplete signing fail clearly', async () => {
  for (const amount of [0, 0.00000999, 10.00000001, NaN, Infinity, '1', 0.000010001]) {
    const { deps, calls } = harness();
    await assert.rejects(preparePostsign({ amount }, deps), /amount|satoshis/);
    assert.equal(calls.length, 0);
  }
  const guarded = harness({ guardError: true });
  await assert.rejects(preparePostsign({ amount: 1 }, guarded.deps), /Regtest required/);
  assert.equal(guarded.calls.length, 1);
  const incomplete = harness({ signComplete: false });
  await assert.rejects(preparePostsign({ amount: 1 }, incomplete.deps), /completely sign/);
  assert.equal(incomplete.calls.some(call => call.method === 'finalizepsbt'), false);
});

test('unsupported input scripts, sighash type and mismatched fee/change/recipient stop before signing', async () => {
  const cases = [
    { transformPsbt: psbt => { psbt.inputs[0].witness_utxo.scriptPubKey.hex = `5120${'11'.repeat(32)}`; }, reason: /native P2WPKH/ },
    { transformPsbt: psbt => { psbt.inputs[0].sighash = 'NONE'; }, reason: /signature hash/ },
    { transformPsbt: psbt => { delete psbt.inputs[0].witness_utxo; }, reason: /native P2WPKH/ },
    { transformPsbt: psbt => { psbt.tx.vout[0].value = 0.5; }, reason: /recipient output amount/ },
    { transformPsbt: psbt => { psbt.tx.vout[1].scriptPubKey.address = 'unexpected'; }, reason: /output address/ },
    { fee: 0.001, reason: /fee does not match/ }, { changepos: 0, reason: /output address/ }, { changepos: 2, reason: /metadata/ }
  ];
  for (const options of cases) {
    const { deps, calls } = harness(options);
    await assert.rejects(preparePostsign({ amount: 1 }, deps), options.reason);
    assert.equal(calls.some(call => call.method === 'walletprocesspsbt'), false);
  }
});

test('final signature/hash-type and decoded raw inconsistencies are rejected', async () => {
  const invalidHash = harness({ hashType: 3 });
  await assert.rejects(preparePostsign({ amount: 1 }, invalidHash.deps), /SIGHASH_ALL/);
  const invalidDecode = harness({ transformDecoded: decoded => { decoded.vin[0].txinwitness[0] = '00'; } });
  await assert.rejects(preparePostsign({ amount: 1 }, invalidDecode.deps), /input\/witness differs/);
});

test('step order and subsequent witness tampering fail without verification calls', async () => {
  const { deps, calls } = harness();
  const draft = await preparePostsign({ amount: 1 }, deps);
  await assert.rejects(verifyPostsign(draft, deps), /mutated experiment/);
  const mutated = await mutatePostsign(draft, deps);
  await assert.rejects(mutatePostsign(mutated, deps), /prepared experiment/);
  const tx = parseTransaction(mutated.mutated.hex);
  const tampered = clone(mutated), raw = Buffer.from(tampered.mutated.hex, 'hex');
  raw[tx.inputs[0].witnessStart + 3] ^= 1;
  tampered.mutated.hex = raw.toString('hex');
  await assert.rejects(verifyPostsign(tampered, deps), /signature|encoding|differs/);
  assert.equal(calls.some(call => call.method === 'testmempoolaccept'), false);
});
