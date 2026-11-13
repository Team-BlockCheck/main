import test from 'node:test';
import assert from 'node:assert/strict';
import { solveHeader, blockHash, corruptSignature, parseTransaction, replaceOutputScript, transactionId, sha256d } from './encoding.mjs';

test('regtest header meets target without changing its body fields', () => {
  const header = Buffer.alloc(80); header.writeUInt32LE(0x207fffff, 72);
  const prefix = header.subarray(0, 76).toString('hex');
  solveHeader(header);
  assert.equal(header.subarray(0, 76).toString('hex'), prefix);
  assert(BigInt(`0x${blockHash(header)}`) <= (0x7fffffn << 232n));
  header.writeUInt32LE(0x1d00ffff, 72);
  assert.throws(() => solveHeader(header), /regtest target/);
});
test('witness mutation preserves serialization and changes one signature byte', () => {
  const signature = Buffer.alloc(71, 0x12); signature[0] = 0x30;
  const raw = Buffer.concat([
    Buffer.from('02000000000101', 'hex'), Buffer.alloc(36), Buffer.from('00ffffffff01', 'hex'),
    Buffer.alloc(8), Buffer.from('01510247', 'hex'), signature,
    Buffer.from('21', 'hex'), Buffer.alloc(33, 2), Buffer.alloc(4)
  ]);
  const changed = Buffer.from(corruptSignature(raw.toString('hex')), 'hex');
  assert.equal(changed.length, raw.length);
  assert.equal(changed.filter((byte, i) => byte !== raw[i]).length, 1);
  assert.equal(changed.at(-1), raw.at(-1));
});

const bScript = `0014${'11'.repeat(20)}`;
const cScript = `0014${'22'.repeat(20)}`;
const changeScript = `0014${'33'.repeat(20)}`;
const compact = n => n < 253 ? Buffer.from([n]) : Buffer.from([253, n & 255, n >> 8]);
function serialized({ scripts = [bScript, changeScript], witness = true, witnessItem = '304402200101', inputCount = 2 } = {}) {
  const uint32 = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
  const inputs = Array.from({ length: inputCount }, (_, i) => Buffer.concat([
    Buffer.alloc(32, 0x40 + i), uint32(i), Buffer.from([0]), uint32(0xfffffffe - i)
  ]));
  const outputs = scripts.map((script, i) => {
    const value = Buffer.alloc(8); value.writeBigUInt64LE(BigInt(1000 + i * 500));
    return Buffer.concat([value, compact(script.length / 2), Buffer.from(script, 'hex')]);
  });
  const witnesses = inputs.map((_, i) => Buffer.concat([
    Buffer.from([2]), compact(witnessItem.length / 2), Buffer.from(witnessItem, 'hex'), Buffer.from([33]), Buffer.alloc(33, 2 + i)
  ]));
  return Buffer.concat([uint32(2), ...(witness ? [Buffer.from([0, 1])] : []), compact(inputs.length), ...inputs,
    compact(outputs.length), ...outputs, ...(witness ? witnesses : []), uint32(37)]).toString('hex');
}

test('output replacement changes only the target script and preserves all inputs, values, change, witnesses and locktime', () => {
  const originalHex = serialized();
  const original = parseTransaction(originalHex);
  const changedHex = replaceOutputScript(originalHex, bScript, cScript);
  const changed = parseTransaction(changedHex);
  const originalBytes = Buffer.from(originalHex, 'hex'), changedBytes = Buffer.from(changedHex, 'hex');
  const target = original.outputs[0];
  assert.equal(originalBytes.length, changedBytes.length);
  assert.deepEqual(changedBytes.subarray(0, target.scriptStart), originalBytes.subarray(0, target.scriptStart));
  assert.deepEqual(changedBytes.subarray(target.scriptEnd), originalBytes.subarray(target.scriptEnd));
  assert.equal(changed.outputs[0].script, cScript);
  assert.equal(changed.outputs[0].value, original.outputs[0].value);
  assert.deepEqual(changed.inputs, original.inputs);
  assert.deepEqual(changed.outputs[1], original.outputs[1]);
  assert.equal(changed.version, original.version);
  assert.equal(changed.locktime, original.locktime);
  assert.notEqual(changedHex, originalHex);
  for (let i = 0; i < originalBytes.length; i++) {
    if (originalBytes[i] !== changedBytes[i]) assert(i >= target.scriptStart && i < target.scriptEnd);
  }
});

test('transaction IDs exclude witnesses and reflect an altered output', () => {
  const originalHex = serialized();
  const parsed = parseTransaction(originalHex);
  const independentlyStripped = serialized({ witness: false });
  assert.equal(parsed.nonWitnessHex, independentlyStripped);
  const expected = Buffer.from(sha256d(Buffer.from(independentlyStripped, 'hex'))).reverse().toString('hex');
  assert.equal(transactionId(originalHex), expected);
  assert.equal(transactionId(serialized({ witnessItem: '304402200202' })), expected);
  assert.notEqual(transactionId(replaceOutputScript(originalHex, bScript, cScript)), expected);
});

test('missing and ambiguous recipient outputs fail without editing a transaction', () => {
  assert.throws(() => replaceOutputScript(serialized({ scripts: [changeScript] }), bScript, cScript), /exactly one.*0/);
  assert.throws(() => replaceOutputScript(serialized({ scripts: [bScript, bScript] }), bScript, cScript), /exactly one.*2/);
  assert.throws(() => replaceOutputScript(serialized(), bScript, bScript), /must differ/);
});

test('replacement supports only equal-length P2WPKH scripts and SegWit serialization', () => {
  for (const invalid of ['', '51', `0020${'11'.repeat(32)}`, `0014${'11'.repeat(19)}`, `0014${'gg'.repeat(20)}`]) {
    assert.throws(() => replaceOutputScript(serialized(), invalid, cScript), /P2WPKH/);
    assert.throws(() => replaceOutputScript(serialized(), bScript, invalid), /P2WPKH/);
  }
  assert.throws(() => replaceOutputScript(serialized({ witness: false }), bScript, cScript), /SegWit/);
});

test('parser rejects invalid hexadecimal, every truncation and appended bytes', () => {
  for (const invalid of [null, undefined, '', '0', 'zz', '00 00', '0011xz']) assert.throws(() => parseTransaction(invalid), /Invalid transaction/);
  const raw = serialized();
  for (let bytes = 0; bytes < raw.length / 2; bytes++) {
    assert.throws(() => parseTransaction(raw.slice(0, bytes * 2)), /Invalid transaction/, `truncation at byte ${bytes}`);
  }
  assert.throws(() => parseTransaction(raw + '00'), /trailing bytes/);
});

test('parser checks canonical CompactSize counts and supported SegWit flags', () => {
  const raw = serialized();
  // Replace the input count byte at offset 6 with equivalent non-minimal forms.
  for (const count of ['fd0200', 'fe02000000', 'ff0200000000000000']) {
    assert.throws(() => parseTransaction(raw.slice(0, 12) + count + raw.slice(14)), /non-canonical CompactSize/);
  }
  assert.throws(() => parseTransaction(raw.slice(0, 12) + 'ffffffffffffffffff' + raw.slice(14)), /supported range/);
  assert.throws(() => parseTransaction(raw.slice(0, 12) + 'fe00000100' + raw.slice(14)), /invalid input count/);
  assert.throws(() => parseTransaction(raw.slice(0, 10) + '02' + raw.slice(12)), /unsupported SegWit flag/);
});

test('parser accepts canonical extended witness lengths and bounds witness metadata', () => {
  const raw = serialized({ witnessItem: 'ab'.repeat(253), inputCount: 1 });
  assert.equal(parseTransaction(raw).inputs[0].witness[0], 'ab'.repeat(253));
  const simple = serialized({ inputCount: 1 });
  const parsed = parseTransaction(simple);
  const offset = parsed.inputs[0].witnessStart * 2;
  assert.throws(() => parseTransaction(simple.slice(0, offset) + 'fd0100' + simple.slice(offset + 2)), /non-canonical CompactSize/);
  assert.throws(() => parseTransaction(simple.slice(0, offset) + 'fc' + simple.slice(offset + 2)), /witness item count/);
  const emptyWitness = simple.slice(0, offset) + '00' + simple.slice(parsed.inputs[0].witnessEnd * 2);
  assert.throws(() => parseTransaction(emptyWitness), /superfluous empty/);
});
