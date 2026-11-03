import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const nodes = ['A', 'B', 'C'];
export const dataRoot = process.env.LAB_TEST_DATA ? path.join(root, '.test-data', path.basename(process.env.LAB_TEST_DATA)) : path.join(root, 'lab-data');
export const ports = process.env.LAB_TEST_DATA ? { A: 20443, B: 20543, C: 20643 } : { A: 19443, B: 19543, C: 19643 };
export const p2p = process.env.LAB_TEST_DATA ? { A: 20444, B: 20544, C: 20644 } : { A: 19444, B: 19544, C: 19644 };
export const walletName = n => `lab-${n}`;
export async function rpc(n, method, params = [], wallet = false) {
  if (!nodes.includes(n)) throw new Error('Unknown node');
  const cookie = await readFile(path.join(dataRoot, n, 'regtest', '.cookie'), 'utf8');
  const response = await fetch(`http://127.0.0.1:${ports[n]}/${wallet ? `wallet/${walletName(n)}` : ''}`, {
    method: 'POST', headers: { Authorization: `Basic ${Buffer.from(cookie.trim()).toString('base64')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(15000)
  });
  const data = await response.json();
  if (data.error) throw new Error(`${method}: ${data.error.message}`);
  return data.result;
}
export async function guard() {
  for (const n of nodes) {
    if ((await rpc(n, 'getblockchaininfo')).chain !== 'regtest') throw new Error('Regtest required');
  }
}
export async function snapshot() {
  return Promise.all(nodes.map(async n => {
    try {
      const [chain, net, peers, mempool] = await Promise.all([
        rpc(n, 'getblockchaininfo'), rpc(n, 'getnetworkinfo'), rpc(n, 'getpeerinfo'), rpc(n, 'getrawmempool')
      ]);
      let balance = null;
      try { balance = await rpc(n, 'getbalances', [], true); } catch { }
      return { id: n, online: true, height: chain.blocks, hash: chain.bestblockhash, chainwork: chain.chainwork,
        chain: chain.chain, pruned: chain.pruned, active: net.networkactive, peers: peers.map(p => ({ address: p.addr, inbound: p.inbound, bytesSent: p.bytessent, bytesReceived: p.bytesrecv })),
        mempool, balance: balance?.mine?.trusted ?? null };
    } catch { return { id: n, online: false, error: '노드에 연결할 수 없습니다. lab.ps1 Start와 로그를 확인하세요.' }; }
  }));
}
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export async function waitFor(fn, message, timeout = 45000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { if (await fn()) return; await sleep(300); }
  throw new Error(message);
}
export async function connect() {
  for (const n of nodes) await rpc(n, 'setnetworkactive', [true]);
  for (const n of ['B', 'C']) await rpc('A', 'addnode', [`127.0.0.1:${p2p[n]}`, 'onetry']);
}
export async function sync(expected) {
  await waitFor(async () => {
    const hashes = await Promise.all(nodes.map(n => rpc(n, 'getbestblockhash')));
    return hashes.every(h => h === (expected || hashes[0]));
  }, '체인 동기화 시간 초과');
}
export async function ensureWallet(n) {
  if ((await rpc(n, 'listwallets')).includes(walletName(n))) return;
  const existing = await rpc(n, 'listwalletdir');
  if (existing.wallets.some(w => w.name === walletName(n))) await rpc(n, 'loadwallet', [walletName(n)]);
  else await rpc(n, 'createwallet', [walletName(n)]);
}
export const address = n => rpc(n, 'getnewaddress', ['', 'bech32'], true);
export async function mine(n, count) {
  return rpc(n, 'generatetoaddress', [count, await address(n)]);
}
