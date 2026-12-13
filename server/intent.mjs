import path from 'node:path';
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { root, dataRoot, nodes, rpc } from './bitcoin.mjs';

// Trusted intents are created locally, outside the HTTP request/proxy path.
const directory = process.env.LAB_TEST_DATA ? path.join(dataRoot, 'api', 'trusted-intents') : path.join(root, '.local', 'trusted-intents');
const sat = amount => Math.round(amount * 1e8);

export function checkIntent(intent, { node, to, amount }) {
  if (!intent || intent.node !== node || intent.address !== to || sat(intent.amount) !== sat(amount)) {
    throw Object.assign(new Error('송금 의도 무결성 검증 실패: 신뢰된 원본 송금 의도와 HTTP 요청이 일치하지 않습니다. PSBT 생성 및 서명을 중단합니다.'), {status: 409, code: 'INTENT_MISMATCH'});
  }
}

// Core exposes v0 outputs in tx.vout and v2 outputs in outputs[].amount/script.
// Normalize real decoded fields; never substitute the requested destination.
const schemaError = message => Object.assign(new Error(`PSBT 출력 검증 불가: ${message}`), {code:'PSBT_SCHEMA_UNSUPPORTED'});

export function psbtOutputs(decoded) {
  let outputs;
  if (decoded?.psbt_version !== undefined && ![0, 2].includes(decoded.psbt_version)) {
    throw schemaError('지원하지 않는 PSBT 버전');
  }
  if (decoded?.psbt_version === 2) {
    if (!Array.isArray(decoded.outputs) || decoded.output_count !== decoded.outputs.length) {
      throw schemaError('v2 출력 개수 또는 출력 배열 오류');
    }
    outputs = decoded.outputs.map((o, n) => ({n, value:o?.amount, scriptPubKey:o?.script}));
  } else {
    outputs = decoded?.tx?.vout;
  }
  if (!Array.isArray(outputs) || !outputs.length || outputs.some(o =>
    typeof o?.value !== 'number' || !Number.isFinite(o.value) || o.value < 0 ||
    !o.scriptPubKey || typeof o.scriptPubKey !== 'object' ||
    typeof o.scriptPubKey.address !== 'string' || !o.scriptPubKey.address
  )) throw schemaError('출력 주소 또는 금액을 읽을 수 없습니다');
  return outputs;
}

export function verifyPsbt(decoded, intent, changePosition) {
  const outputs = psbtOutputs(decoded);
  if (!Number.isInteger(changePosition) || changePosition < -1 || changePosition >= outputs.length || outputs.length > 2) {
    throw schemaError('거스름돈 위치 또는 출력 개수 오류');
  }
  const payees = outputs.filter((_, i) => i !== changePosition);
  if (payees.length !== 1 || payees[0].scriptPubKey.address !== intent.address || sat(payees[0].value) !== sat(intent.amount)) {
    throw Object.assign(new Error('PSBT 검증 실패: 수신 주소 또는 금액이 원래 송금 의도와 다릅니다. 서명을 중단합니다.'), {status:409, code:'PSBT_OUTPUT_MISMATCH'});
  }
  return {recipient:intent.address, amount:intent.amount, changePosition, outputs:outputs.map(o => ({address:o.scriptPubKey.address, value:o.value}))};
}

export async function saveIntent({node,address,amount}) {
  if (!nodes.includes(node) || typeof address !== 'string' || !address || !(amount >= 0.00001 && amount <= 10)) throw new Error('노드, 주소, 송금액이 올바르지 않습니다.');
  await mkdir(directory,{recursive:true,mode:0o700});
  const id=randomBytes(16).toString('hex');
  await writeFile(path.join(directory,`${id}.json`),JSON.stringify({node,address,amount,createdAt:Date.now()}),{flag:'wx',mode:0o600});
  return id;
}

export function validateIntentRecord(intent, now = Date.now()) {
  // Validate persisted data, even though the local directory is the trust
  // boundary. Malformed/future-dated baselines must never reach signing.
  if (!intent || !nodes.includes(intent.node) || typeof intent.address !== 'string' ||
      !intent.address || !Number.isFinite(intent.amount) ||
      intent.amount < 0.00001 || intent.amount > 10 ||
      !Number.isFinite(intent.createdAt) || intent.createdAt > now + 60_000) {
    throw Object.assign(new Error('로컬 송금 의도 파일의 형식 또는 값이 올바르지 않습니다.'),{status:409,code:'INTENT_INVALID'});
  }
  if (now-intent.createdAt>15*60*1000) throw Object.assign(new Error('송금 의도 유효기간(15분)이 지났습니다.'),{status:409,code:'INTENT_EXPIRED'});
  return intent;
}

export async function loadIntent(id) {
  if (typeof id !== 'string' || !/^[a-f0-9]{32}$/.test(id)) throw Object.assign(new Error('신뢰된 송금 의도 ID를 입력하세요.'),{status:400});
  let intent;
  try {intent=JSON.parse(await readFile(path.join(directory,`${id}.json`),'utf8'));}
  catch {throw Object.assign(new Error('신뢰된 송금 의도가 없습니다. 로컬에서 먼저 생성하세요.'),{status:409});}
  validateIntentRecord(intent);
  return intent;
}

export async function consumeIntent(id) {
  // Rename atomically so a successful signing request cannot reuse the same intent.
  await rename(path.join(directory,`${id}.json`),path.join(directory,`${id}.used`));
}

// Verify the designated change output against the sender's actual wallet.
export async function verifyChangeOwnership(node, decoded, changePosition, log, call = rpc) {
  const outputs = psbtOutputs(decoded);
  if (!Number.isInteger(changePosition) || changePosition < -1 || changePosition >= outputs.length || outputs.length > 2) throw schemaError('거스름돈 위치 또는 출력 개수 오류');
  if (changePosition === -1) { log('psbt-change-check', {matched:true, changePresent:false}); return; }
  const address = outputs[changePosition].scriptPubKey.address;
  let info;
  try { info = await call(node, 'getaddressinfo', [address], true); }
  catch (error) { log('psbt-change-check', {matched:false, address, code:'PSBT_CHANGE_CHECK_ERROR'}); throw Object.assign(new Error('거스름돈 소유권 확인 실패: '+error.message), {status:409,code:'PSBT_CHANGE_CHECK_ERROR'}); }
  const matched = info?.ismine === true && info?.ischange === true && info?.iswatchonly !== true;
  log('psbt-change-check', {matched, address, ismine:info?.ismine, ischange:info?.ischange});
  if (!matched) throw Object.assign(new Error('PSBT 거스름돈이 송금 지갑의 내부 주소가 아닙니다. 서명을 중단합니다.'), {status:409,code:'PSBT_CHANGE_MISMATCH'});
}
