import { nodes, rpc } from './bitcoin.mjs';

const sat = amount => Math.round(amount * 1e8);
const validAmount = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;

// Read the finalized/confirmed transaction itself, never substitute request data.
export function transactionEvidence(decoded, changePosition, source) {
  if (typeof decoded?.txid !== 'string' || !decoded.txid || !Array.isArray(decoded.vout) || !decoded.vout.length || decoded.vout.length > 2 ||
      !Number.isInteger(changePosition) || changePosition < -1 || changePosition >= decoded.vout.length) {
    throw new Error('실제 거래의 출력 또는 거스름돈 위치를 확인할 수 없습니다.');
  }
  const outputs = decoded.vout.map((output, index) => {
    if (!validAmount(output.value) || typeof output.scriptPubKey?.address !== 'string' || !output.scriptPubKey.address || output.n !== index) {
      throw new Error('실제 거래의 수신 주소와 금액을 읽을 수 없습니다.');
    }
    return { index, address: output.scriptPubKey.address, amount: output.value, change: index === changePosition };
  });
  const recipients = outputs.filter(output => !output.change);
  if (recipients.length !== 1) throw new Error('실제 거래의 수신 출력을 구분할 수 없습니다.');
  return { source, txid: decoded.txid, address: recipients[0].address, amount: recipients[0].amount, outputs };
}

export function sameOutputs(left, right) {
  return left.length === right.length && left.every((output, index) =>
    output.index === right[index].index && output.address === right[index].address &&
    sat(output.amount) === sat(right[index].amount) && output.change === right[index].change);
}

export function balanceChanges(before, after) {
  return nodes.map(node => {
    const previous = before.find(entry => (entry.node ?? entry.id) === node)?.balance;
    const current = after.find(entry => (entry.node ?? entry.id) === node)?.balance;
    const known = value => typeof value === 'number' && Number.isFinite(value);
    return { node, before: known(previous) ? previous : null, after: known(current) ? current : null,
      delta: known(previous) && known(current) ? (sat(current) - sat(previous)) / 1e8 : null };
  });
}

// Bound observation time: lack of an observation is not proof of failed delivery.
// Keep positive sightings even when a later query fails or the transaction leaves
// that mempool. These records are captured before this server creates a block.
export async function observeMempools(txid, requiredNodes, { timeoutMs = 15000, intervalMs = 150, call = rpc } = {}) {
  const started = Date.now();
  const observations = nodes.map(node => ({ node, seen: null, firstSeenAt: null, checkedAt: null }));
  let complete = false;
  do {
    await Promise.all(observations.map(async observation => {
      try {
        const mempool = await call(observation.node, 'getrawmempool');
        if (!Array.isArray(mempool)) throw new Error('미확정 거래 조회 결과를 읽을 수 없습니다.');
        observation.checkedAt = new Date().toISOString();
        observation.seen = observation.seen === true || mempool.includes(txid);
        if (observation.seen && !observation.firstSeenAt) observation.firstSeenAt = observation.checkedAt;
        delete observation.error;
      } catch (error) {
        observation.checkedAt = new Date().toISOString();
        observation.error = error.message;
      }
    }));
    complete = requiredNodes.every(node => observations.find(observation => observation.node === node)?.seen === true);
    if (complete || Date.now() - started >= timeoutMs) break;
    await new Promise(resolve => setTimeout(resolve, Math.min(intervalMs, timeoutMs - (Date.now() - started))));
  } while (Date.now() - started <= timeoutMs);
  return { txid, requiredNodes, complete, timedOut: !complete, observedAt: new Date().toISOString(), nodes: observations };
}
