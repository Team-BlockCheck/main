import { createHash, randomBytes } from 'node:crypto';
import { rpc, guard, receivingAddress, address } from './bitcoin.mjs';
import { psbtOutputs } from './intent.mjs';
import { parseTransaction, replaceOutputScript, transactionId } from './encoding.mjs';

const defaults = { rpc, guard, receivingAddress, address };
const p2wpkh = script => typeof script === 'string' && /^0014[0-9a-f]{40}$/i.test(script);
const fail = message => { throw new Error(`Post-signature experiment: ${message}`); };
const check = (condition, message) => { if (!condition) fail(message); };
const satoshis = (amount, label = 'amount') => {
  check(typeof amount === 'number' && Number.isFinite(amount) && amount >= 0 && amount <= 21000000, `invalid ${label}`);
  const value = Math.round(amount * 1e8);
  check(Number.isSafeInteger(value) && Math.abs(amount * 1e8 - value) < 0.00001, `${label} must use whole satoshis`);
  return BigInt(value);
};
const hash160 = bytes => createHash('ripemd160').update(createHash('sha256').update(bytes).digest()).digest('hex');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// This checks the signature encoding and hash-type byte. Only Bitcoin Core's
// script verification below establishes whether the signature is valid.
function assertAllSignature(hex) {
  check(typeof hex === 'string' && /^(?:[0-9a-f]{2})+$/i.test(hex), 'invalid witness signature');
  const sig = Buffer.from(hex, 'hex');
  check(sig.length >= 9 && sig.length <= 73 && sig.at(-1) === 1, 'every input must use SIGHASH_ALL (01)');
  check(sig[0] === 0x30 && sig[1] === sig.length - 3 && sig[2] === 2, 'unsupported DER signature encoding');
  const rLength = sig[3], sTag = 4 + rLength;
  check(rLength > 0 && sTag + 2 < sig.length && sig[sTag] === 2, 'unsupported DER signature encoding');
  const sLength = sig[sTag + 1];
  check(sLength > 0 && rLength + sLength + 7 === sig.length, 'unsupported DER signature encoding');
  for (const [start, length] of [[4, rLength], [sTag + 2, sLength]]) {
    check(!(sig[start] & 0x80) && !(length > 1 && sig[start] === 0 && !(sig[start + 1] & 0x80)), 'unsupported DER signature integer');
  }
}

function assertInputs(tx, prevouts) {
  check(tx.segwit && tx.inputs.length > 0 && tx.inputs.length === prevouts.length, 'native P2WPKH inputs are required');
  tx.inputs.forEach((input, i) => {
    const prevout = prevouts[i];
    check(input.txid === prevout.txid && input.vout === prevout.vout, 'signed input differs from funded PSBT');
    check(p2wpkh(prevout.script) && input.scriptSig === '' && input.witness.length === 2, 'only native P2WPKH inputs are supported');
    assertAllSignature(input.witness[0]);
    const key = input.witness[1];
    check(/^(02|03)[0-9a-f]{64}$/i.test(key) && hash160(Buffer.from(key, 'hex')) === prevout.script.slice(4).toLowerCase(), 'P2WPKH public key does not match its prevout');
    check(input.sequence >= 0xfffffffe, 'replaceable inputs are unsupported');
  });
}

async function destination(deps, value, label) {
  check(typeof value === 'string' && value.length > 0, `missing ${label} address`);
  const validated = await deps.rpc('A', 'validateaddress', [value]);
  check(validated?.isvalid === true && validated.iswitness === true && validated.witness_version === 0 && p2wpkh(validated.scriptPubKey), `${label} must be a regtest native P2WPKH address`);
  return { address: value, script: validated.scriptPubKey.toLowerCase() };
}

function validateOutputs(outputs, changePosition, recipient, change, amount) {
  check(Array.isArray(outputs) && outputs.length > 0 && outputs.length <= 2 && Number.isInteger(changePosition) && changePosition >= -1 && changePosition < outputs.length, 'invalid fee/change output metadata');
  check(outputs.length === (changePosition === -1 ? 1 : 2), 'unexpected funded outputs');
  let paymentIndex;
  outputs.forEach((output, index) => {
    const expected = index === changePosition ? change : recipient;
    check(output.scriptPubKey?.hex?.toLowerCase() === expected.script && output.scriptPubKey?.address === expected.address, 'funded output address/script does not match the plan');
    const value = satoshis(output.value, 'output amount');
    if (index === changePosition) check(value > 0n, 'change output must be positive');
    else { check(value === amount, 'recipient output amount differs from the plan'); paymentIndex = index; }
  });
  return paymentIndex;
}

function validateDecoded(decoded, parsed) {
  check(decoded && decoded.txid === transactionId(parsed.nonWitnessHex) && decoded.version === parsed.version && decoded.locktime === parsed.locktime, 'decoded transaction header/txid differs from raw bytes');
  check(Array.isArray(decoded.vin) && decoded.vin.length === parsed.inputs.length && Array.isArray(decoded.vout) && decoded.vout.length === parsed.outputs.length, 'decoded transaction input/output count differs from raw bytes');
  decoded.vin.forEach((input, i) => {
    const raw = parsed.inputs[i];
    check(input.txid === raw.txid && input.vout === raw.vout && input.scriptSig?.hex === raw.scriptSig && input.sequence === raw.sequence && same(input.txinwitness, raw.witness), 'decoded transaction input/witness differs from raw bytes');
  });
  decoded.vout.forEach((output, i) => {
    check(output.n === i && output.scriptPubKey?.hex?.toLowerCase() === parsed.outputs[i].script && satoshis(output.value, 'decoded output') === parsed.outputs[i].value, 'decoded transaction output differs from raw bytes');
  });
}

function internalDraft(draft, stage) {
  check(draft && draft.stage === stage && /^[a-f0-9]{32}$/.test(draft.id) && draft.original?.hex && draft._plan && Array.isArray(draft._prevouts), `a ${stage} experiment is required`);
  return draft._plan;
}

export async function preparePostsign({ amount } = {}, dependencies = {}) {
  const deps = { ...defaults, ...dependencies };
  check(typeof amount === 'number' && amount >= 0.00001 && amount <= 10, 'amount must be 0.00001–10 BTC');
  const amountSats = satoshis(amount);
  await deps.guard();
  const recipient = await destination(deps, await deps.receivingAddress('B'), 'B');
  const replacement = await destination(deps, await deps.receivingAddress('C'), 'C');
  const change = await destination(deps, await deps.address('A'), 'A change');
  check(new Set([recipient.script, replacement.script, change.script]).size === 3, 'B, C and change destinations must be distinct');
  const funded = await deps.rpc('A', 'walletcreatefundedpsbt', [[], [{ [recipient.address]: amount }], 0,
    { fee_rate: 1, replaceable: false, lockUnspents: false, changeAddress: change.address }, true], true);
  check(typeof funded?.psbt === 'string' && funded.psbt.length > 0, 'funded PSBT was not returned');
  const decoded = await deps.rpc('A', 'decodepsbt', [funded.psbt]);
  const outputs = psbtOutputs(decoded);
  const paymentIndex = validateOutputs(outputs, funded.changepos, recipient, change, amountSats);
  check(Array.isArray(decoded.inputs) && decoded.inputs.length > 0 && Array.isArray(decoded.tx?.vin) && decoded.inputs.length === decoded.tx.vin.length, 'unsupported PSBT input metadata');
  const prevouts = decoded.inputs.map((input, i) => {
    const vin = decoded.tx.vin[i], utxo = input.witness_utxo;
    check(p2wpkh(utxo?.scriptPubKey?.hex) && typeof vin?.txid === 'string' && /^[a-f0-9]{64}$/i.test(vin.txid) && Number.isInteger(vin.vout) && vin.vout >= 0, 'all funded inputs must be native P2WPKH with witness UTXO metadata');
    check(!input.sighash || input.sighash === 'ALL', 'PSBT requests an unsupported signature hash type');
    return { txid: vin.txid, vout: vin.vout, script: utxo.scriptPubKey.hex.toLowerCase(), value: satoshis(utxo.amount, 'input amount').toString() };
  });
  const fee = satoshis(funded.fee, 'fee');
  const calculatedFee = prevouts.reduce((total, prevout) => total + BigInt(prevout.value), 0n) - outputs.reduce((total, output) => total + satoshis(output.value), 0n);
  check(fee > 0n && fee === calculatedFee, 'explicit funded fee does not match input/output amounts');
  const signed = await deps.rpc('A', 'walletprocesspsbt', [funded.psbt, true, 'ALL'], true);
  check(signed?.complete === true && typeof signed.psbt === 'string', 'wallet could not completely sign the PSBT');
  const finalized = await deps.rpc('A', 'finalizepsbt', [signed.psbt]);
  check(finalized?.complete === true && typeof finalized.hex === 'string', 'signed transaction could not be finalized');
  const parsed = parseTransaction(finalized.hex);
  assertInputs(parsed, prevouts);
  const rawDecoded = await deps.rpc('A', 'decoderawtransaction', [finalized.hex]);
  validateDecoded(rawDecoded, parsed);
  validateOutputs(rawDecoded.vout, funded.changepos, recipient, change, amountSats);
  check(parsed.version === decoded.tx.version && parsed.locktime === decoded.tx.locktime && parsed.outputs.length === outputs.length, 'signing changed the funded transaction');
  parsed.outputs.forEach((output, i) => check(output.script === outputs[i].scriptPubKey.hex.toLowerCase() && output.value === satoshis(outputs[i].value), 'signing changed a funded output'));
  parsed.inputs.forEach((input, i) => check(input.sequence === decoded.tx.vin[i].sequence, 'signing changed an input sequence'));
  return {
    id: randomBytes(16).toString('hex'), createdAt: new Date().toISOString(), stage: 'prepared',
    from: 'A', to: 'B', replacement: 'C', amount,
    original: { hex: finalized.hex.toLowerCase(), txid: rawDecoded.txid, address: recipient.address }, mutated: null,
    fee: funded.fee, change: funded.changepos === -1 ? null : { address: change.address, amount: outputs[funded.changepos].value, position: funded.changepos },
    signaturesPreserved: false, broadcast: false, results: { original: null, mutated: null }, outcome: null,
    _plan: { recipient, replacement, change, changePosition: funded.changepos, paymentIndex }, _prevouts: prevouts
  };
}

function mutationEvidence(draft) {
  const plan = draft._plan;
  const original = parseTransaction(draft.original.hex), mutated = parseTransaction(draft.mutated.hex);
  assertInputs(original, draft._prevouts); assertInputs(mutated, draft._prevouts);
  const expected = replaceOutputScript(draft.original.hex, plan.recipient.script, plan.replacement.script);
  check(expected === draft.mutated.hex, 'mutated transaction differs outside the recipient script');
  check(same(original.inputs.map(i => i.witness), mutated.inputs.map(i => i.witness)), 'mutation changed a witness/signature');
  const source = Buffer.from(draft.original.hex, 'hex'), changed = Buffer.from(draft.mutated.hex, 'hex');
  let changedBytes = 0;
  for (let i = 0; i < source.length; i++) if (source[i] !== changed[i]) changedBytes++;
  return { outputIndex: plan.paymentIndex, originalScript: plan.recipient.script, replacementScript: plan.replacement.script,
    changedBytes, onlyRecipientScriptChanged: true, signaturesPreserved: true, sighash: 'ALL', inputCount: original.inputs.length };
}

export async function mutatePostsign(draft, dependencies = {}) {
  const deps = { ...defaults, ...dependencies }, plan = internalDraft(draft, 'prepared');
  await deps.guard();
  const hex = replaceOutputScript(draft.original.hex, plan.recipient.script, plan.replacement.script);
  const decoded = await deps.rpc('A', 'decoderawtransaction', [hex]);
  const parsed = parseTransaction(hex);
  validateDecoded(decoded, parsed);
  validateOutputs(decoded.vout, plan.changePosition, plan.replacement, plan.change, satoshis(draft.amount));
  const changed = { ...draft, stage: 'mutated', mutated: { hex, txid: decoded.txid, address: plan.replacement.address }, signaturesPreserved: true };
  return { ...changed, mutation: mutationEvidence(changed) };
}

function acceptance(result) {
  check(Array.isArray(result) && result.length === 1 && result[0] && typeof result[0].allowed === 'boolean', 'unexpected testmempoolaccept response');
  return result[0];
}
function signatureRejection(result) {
  const reason = result['reject-reason'] || '';
  return result.allowed === false && /(?:non-)?mandatory-script-verify-flag(?:-failed)?|signature.*(?:check|valid|zero)|script.*(?:verification|verify)|CHECK(?:MULTI)?SIG/i.test(reason)
    && !/conflict|missing|fee|already|nonfinal|too-long/i.test(reason);
}

export async function verifyPostsign(draft, dependencies = {}) {
  const deps = { ...defaults, ...dependencies };
  internalDraft(draft, 'mutated');
  await deps.guard();
  const mutation = mutationEvidence(draft);
  // Separate dry runs are essential: treating these as a package would introduce
  // a double-spend conflict between the two versions and mask signature failure.
  const original = acceptance(await deps.rpc('A', 'testmempoolaccept', [[draft.original.hex]]));
  const mutated = acceptance(await deps.rpc('A', 'testmempoolaccept', [[draft.mutated.hex]]));
  const outcome = original.allowed === true && signatureRejection(mutated) ? 'signature-rejected' : 'inconclusive';
  return { ...draft, stage: 'verified', signaturesPreserved: true, mutation, broadcast: false, results: { original, mutated }, outcome };
}

export function publicPostsign(draft) {
  if (!draft) return null;
  const { id, createdAt, stage, from, to, replacement, amount, original, mutated, fee, change, signaturesPreserved, broadcast, results, outcome, mutation } = draft;
  return structuredClone({ id, createdAt, stage, from, to, replacement, amount, original, mutated, fee, change, signaturesPreserved, broadcast, results, outcome, mutation });
}
