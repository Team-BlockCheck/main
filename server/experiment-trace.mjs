import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdir, readFile, writeFile, rename, unlink } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import path from 'node:path';

export const traceIdPattern = /^EXP-\d{6,16}$/;
const context = new AsyncLocalStorage();

// Serialize allocation and persist before returning an ID. History deletion does
// not reset this counter, and older history can establish the migration floor.
export function createTraceAllocator(directory, history = []) {
  const file = path.join(directory, 'experiment-sequence.json');
  let floor = history.reduce((last, record) => traceIdPattern.test(record?.traceId || '')
    ? Math.max(last, Number(record.traceId.slice(4))) : last, 0);
  let pending = Promise.resolve();
  return () => {
    const allocation = pending.then(async () => {
      await mkdir(directory, { recursive: true });
      let previous = 0;
      try {
        const saved = JSON.parse(await readFile(file, 'utf8'));
        if (!Number.isSafeInteger(saved.lastIssued) || saved.lastIssued < 0) throw new Error('Invalid experiment sequence');
        previous = saved.lastIssued;
      } catch (error) { if (error.code !== 'ENOENT') throw error; }
      const next = Math.max(previous, floor) + 1;
      if (!Number.isSafeInteger(next)) throw new Error('실행 ID 번호 범위를 초과했습니다.');
      const temporary = `${file}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
      try {
        await writeFile(temporary, JSON.stringify({ lastIssued: next }), { flag: 'wx', mode: 0o600 });
        await rename(temporary, file);
      } finally { await unlink(temporary).catch(() => {}); }
      floor = next;
      return `EXP-${String(next).padStart(6, '0')}`;
    });
    pending = allocation.catch(() => {});
    return allocation;
  };
}

export const currentTraceId = () => context.getStore()?.traceId;

export async function withTrace(traceId, log, task) {
  const state = { traceId, log, sequence: 0, active: true };
  try { return await context.run(state, task); }
  finally { state.active = false; }
}

function summarize(result) {
  if (result === null || result === undefined) return null;
  if (typeof result === 'boolean' || typeof result === 'number') return result;
  // Strings may be signed PSBTs, raw transactions or wallet data. Retain hashes only.
  if (typeof result === 'string') return /^[a-f0-9]{64}$/i.test(result) ? { hash: result } : { type: 'string' };
  if (Array.isArray(result)) return { type: 'array', count: result.length };
  const safe = {};
  for (const key of ['txid', 'wtxid', 'blockhash', 'confirmations', 'complete', 'allowed', 'chain', 'blocks', 'bestblockhash']) {
    if (typeof result[key] === 'string' || typeof result[key] === 'boolean' || typeof result[key] === 'number') safe[key] = result[key];
  }
  return safe;
}

// The RPC ID appears in captured JSON-RPC traffic; the matching event links it to
// the HTTP execution without logging cookies, credentials, RPC params or raw PSBTs.
export async function traceRpc(node, method, task) {
  const state = context.getStore();
  if (!state?.active) return task(1);
  const rpcId = `${state.traceId}-RPC-${String(++state.sequence).padStart(4, '0')}`;
  const started = Date.now();
  try {
    const result = await task(rpcId);
    if (state.active) state.log('rpc', { rpcId, node, method, success: true, durationMs: Date.now() - started, resultSummary: summarize(result) });
    return result;
  } catch (error) {
    if (state.active) state.log('rpc', { rpcId, node, method, success: false, durationMs: Date.now() - started, error: error.message });
    throw error;
  }
}
