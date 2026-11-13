import { createHash } from 'node:crypto';
export const sha256d = b => createHash('sha256').update(createHash('sha256').update(b).digest()).digest();
export const blockHash = b => Buffer.from(sha256d(b.subarray(0, 80))).reverse().toString('hex');

// Regtest proof of work; reject other targets rather than performing expensive mining.
export function solveHeader(header) {
  const bits = header.readUInt32LE(72);
  if (bits !== 0x207fffff) throw new Error('Only standard regtest target supported');
  const target = BigInt(bits & 0xffffff) << (8n * (BigInt(bits >>> 24) - 3n));
  for (let nonce = 0; nonce < 100000; nonce++) {
    header.writeUInt32LE(nonce, 76);
    if (BigInt(`0x${blockHash(header)}`) <= target) return header;
  }
  throw new Error('Regtest PoW search limit');
}

export function corruptSignature(hex) {
  const tx = Buffer.from(hex, 'hex');
  let pos = 4;
  const compact = () => {
    const v = tx[pos++];
    if (v < 253) return v;
    if (v === 253) { const n = tx.readUInt16LE(pos); pos += 2; return n; }
    throw new Error('Unexpected large test transaction');
  };
  if (tx[pos++] !== 0 || tx[pos++] !== 1) throw new Error('Expected SegWit transaction');
  const inputs = compact();
  for (let i = 0; i < inputs; i++) { pos += 36; const length = compact(); pos += length + 4; }
  const outputs = compact();
  for (let i = 0; i < outputs; i++) { pos += 8; const length = compact(); pos += length; }
  for (let i = 0; i < inputs; i++) {
    const items = compact();
    for (let j = 0; j < items; j++) {
      const length = compact();
      if (length >= 70 && length <= 73 && tx[pos] === 0x30) {
        tx[pos + 10] ^= 1;
        return tx.toString('hex');
      }
      pos += length;
    }
  }
  throw new Error('DER signature not found');
}

// Parse before editing: Buffer.from(hex, 'hex') alone silently accepts truncated
// or non-hex input. Offsets refer to the original, complete serialization.
export function parseTransaction(hex) {
  const invalid = detail => new Error(`Invalid transaction: ${detail}`);
  if (typeof hex !== 'string' || !hex.length || hex.length % 2 || !/^[0-9a-f]+$/i.test(hex)) {
    throw invalid('expected an even-length hexadecimal string');
  }
  if (hex.length > 8_000_000) throw invalid('transaction exceeds the supported size');
  const raw = Buffer.from(hex, 'hex');
  let pos = 0;
  const need = length => {
    if (!Number.isSafeInteger(length) || length < 0 || length > raw.length - pos) throw invalid('truncated serialization');
  };
  const take = length => { need(length); const result = raw.subarray(pos, pos + length); pos += length; return result; };
  const uint32 = () => { need(4); const n = raw.readUInt32LE(pos); pos += 4; return n; };
  const compact = () => {
    const tag = take(1)[0];
    if (tag < 253) return tag;
    const bytes = tag === 253 ? 2 : tag === 254 ? 4 : 8;
    need(bytes);
    const n = bytes === 2 ? BigInt(raw.readUInt16LE(pos)) : bytes === 4 ? BigInt(raw.readUInt32LE(pos)) : raw.readBigUInt64LE(pos);
    pos += bytes;
    if ((tag === 253 && n < 253n) || (tag === 254 && n <= 0xffffn) || (tag === 255 && n <= 0xffffffffn)) {
      throw invalid('non-canonical CompactSize');
    }
    if (n > BigInt(Number.MAX_SAFE_INTEGER)) throw invalid('CompactSize exceeds the supported range');
    return Number(n);
  };
  need(4);
  const version = raw.readInt32LE(pos); pos += 4;
  need(1);
  let segwit = false;
  if (raw[pos] === 0) {
    take(1);
    if (take(1)[0] !== 1) throw invalid('unsupported SegWit flag');
    segwit = true;
  }
  const inputsStart = pos;
  const inputCount = compact();
  // Every input requires at least an outpoint, empty script length and sequence.
  if (!inputCount || inputCount > Math.floor((raw.length - pos) / 41)) throw invalid('invalid input count');
  const inputs = [];
  for (let i = 0; i < inputCount; i++) {
    const start = pos;
    const txid = Buffer.from(take(32)).reverse().toString('hex');
    const vout = uint32();
    const scriptSig = take(compact()).toString('hex');
    const sequence = uint32();
    inputs.push({ txid, vout, scriptSig, sequence, witness: [], start, end: pos });
  }
  const outputCount = compact();
  if (!outputCount || outputCount > Math.floor((raw.length - pos) / 9)) throw invalid('invalid output count');
  const outputs = [];
  for (let i = 0; i < outputCount; i++) {
    const start = pos;
    need(8); const value = raw.readBigUInt64LE(pos); pos += 8;
    const scriptLength = compact();
    const scriptStart = pos;
    const script = take(scriptLength).toString('hex');
    outputs.push({ value, script, start, end: pos, scriptStart, scriptEnd: pos });
  }
  const outputsEnd = pos;
  if (segwit) {
    let hasWitness = false;
    for (const input of inputs) {
      input.witnessStart = pos;
      const itemCount = compact();
      if (itemCount > raw.length - pos) throw invalid('invalid witness item count');
      if (itemCount) hasWitness = true;
      for (let i = 0; i < itemCount; i++) input.witness.push(take(compact()).toString('hex'));
      input.witnessEnd = pos;
    }
    if (!hasWitness) throw invalid('superfluous empty SegWit witness');
  }
  const locktimeStart = pos;
  const locktime = uint32();
  if (pos !== raw.length) throw invalid('trailing bytes');
  const nonWitnessHex = Buffer.concat([raw.subarray(0, 4), raw.subarray(inputsStart, outputsEnd), raw.subarray(locktimeStart)]).toString('hex');
  return { version, segwit, inputs, outputs, locktime, inputsStart, outputsEnd, locktimeStart, nonWitnessHex };
}

export function transactionId(hex) {
  const parsed = parseTransaction(hex);
  return Buffer.from(sha256d(Buffer.from(parsed.nonWitnessHex, 'hex'))).reverse().toString('hex');
}

// Keep every signed byte intact except for one equal-length P2WPKH output.
// This deliberately does not recalculate or replace any signature.
export function replaceOutputScript(hex, fromScript, toScript) {
  const p2wpkh = script => typeof script === 'string' && /^0014[0-9a-f]{40}$/i.test(script);
  if (!p2wpkh(fromScript) || !p2wpkh(toScript)) throw new Error('Only P2WPKH output scripts are supported');
  const source = fromScript.toLowerCase(), target = toScript.toLowerCase();
  if (source === target) throw new Error('Replacement output script must differ');
  const parsed = parseTransaction(hex);
  if (!parsed.segwit) throw new Error('Expected a signed SegWit transaction');
  const matches = parsed.outputs.filter(output => output.script === source);
  if (matches.length !== 1) throw new Error(`Expected exactly one matching output script; found ${matches.length}`);
  const output = matches[0];
  const changed = Buffer.from(hex, 'hex');
  Buffer.from(target, 'hex').copy(changed, output.scriptStart);
  return changed.toString('hex');
}
