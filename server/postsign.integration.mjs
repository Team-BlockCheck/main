// Opt-in real Core check. Uses fresh regtest data, never the running lab wallets.
import assert from 'node:assert/strict';
import { access, mkdir, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import path from 'node:path';

process.env.LAB_TEST_DATA = `postsign-${Date.now()}`;
const { dataRoot, nodes, ports, p2p, rpc, guard, waitFor, fundNode, snapshot } = await import('./bitcoin.mjs');
const { bootstrap } = await import('./experiments.mjs');
const { preparePostsign, mutatePostsign, verifyPostsign, publicPostsign } = await import('./postsign.mjs');
const executable = process.env.LAB_BITCOIND || 'C:\\Program Files\\Bitcoin\\daemon\\bitcoind.exe';
const children = [];
const started = [];

async function portAvailable(port) {
  const probe = createServer();
  await new Promise((resolve, reject) => {
    probe.once('error', () => reject(new Error(`Test port ${port} is in use; no nodes were changed.`)));
    probe.listen(port, '127.0.0.1', () => probe.close(resolve));
  });
}
const state = async () => ({
  nodes: (await snapshot()).map(({ id, height, hash, balance, mempool }) => ({ id, height, hash, balance, mempool })),
  locks: await Promise.all(nodes.map(n => rpc(n, 'listlockunspent', [], true)))
});

try {
  await access(executable);
  for (const port of [...Object.values(ports), ...Object.values(p2p)]) await portAvailable(port);
  await mkdir(dataRoot, { recursive: true });
  for (const node of nodes) {
    const directory = path.join(dataRoot, node);
    await mkdir(directory, { recursive: true });
    await writeFile(path.join(directory, 'bitcoin.conf'), [
      'regtest=1', 'server=1', 'dbcache=16', 'maxmempool=16', 'maxconnections=16',
      'rpcthreads=2', 'par=1', 'discover=0', 'natpmp=0', 'listenonion=0', 'printtoconsole=0',
      '[regtest]', 'connect=0', 'dnsseed=0', `port=${p2p[node]}`, `bind=127.0.0.1:${p2p[node]}`,
      `rpcport=${ports[node]}`, 'rpcbind=127.0.0.1', 'rpcallowip=127.0.0.1'
    ].join('\n'));
    const child = spawn(executable, [`-datadir=${directory}`, '-regtest'], { windowsHide: true, stdio: 'ignore' });
    children.push(child);
    let startupError;
    child.on('error', error => { startupError = error; });
    await waitFor(async () => {
      if (startupError) throw startupError;
      if (child.exitCode !== null) throw new Error(`Test node ${node} exited: ${child.exitCode}`);
      try { return (await rpc(node, 'getblockchaininfo')).chain === 'regtest'; } catch { return false; }
    }, `Test node ${node} did not start`, 30000);
    started.push(node);
  }
  await guard();
  await bootstrap(() => {});
  await waitFor(async () => (await Promise.all(nodes.map(n => rpc(n, 'getpeerinfo')))).every(peers => peers.length > 0), 'Test peer handshake did not complete');
  await fundNode('A', 10);
  const before = await state();
  const inspectRpc = async (node, method, params, wallet) => {
    const result = await rpc(node, method, params, wallet);
    if (method === 'decodepsbt') await writeFile(path.join(dataRoot, 'decoded-psbt.json'), JSON.stringify(result, null, 2));
    return result;
  };
  const prepared = await preparePostsign({ amount: 1 }, { rpc: inspectRpc });
  const mutated = await mutatePostsign(prepared);
  assert.equal(mutated.signaturesPreserved, true);
  const originalTx = await rpc('A', 'decoderawtransaction', [mutated.original.hex]);
  const alteredTx = await rpc('A', 'decoderawtransaction', [mutated.mutated.hex]);
  assert.deepEqual(originalTx.vin, alteredTx.vin);
  assert.deepEqual(originalTx.vout.map(o => o.value), alteredTx.vout.map(o => o.value));
  assert.equal(originalTx.vout.filter((o, i) => o.scriptPubKey.hex !== alteredTx.vout[i].scriptPubKey.hex).length, 1);
  assert.notEqual(originalTx.txid, alteredTx.txid);
  const verified = await verifyPostsign(mutated);
  assert.equal(verified.results.original.allowed, true);
  assert.equal(verified.results.mutated.allowed, false);
  assert.equal(verified.outcome, 'signature-rejected');
  assert.equal(verified.broadcast, false);
  assert.deepEqual(await state(), before, 'A dry-run must not change balances, blocks, mempools, or wallet locks');
  const report = { coreVersion: (await rpc('A', 'getnetworkinfo')).subversion, dryRunStateUnchanged: true, result: publicPostsign(verified) };
  await writeFile(path.join(dataRoot, 'postsign-report.json'), JSON.stringify(report, null, 2));
  console.log(`PASS ${report.coreVersion}: original accepted; changed recipient rejected; signatures preserved; no transfer, mining, or wallet locks`);
  console.log(`Rejection: ${verified.results.mutated['reject-reason']}`);
  console.log(`Evidence: ${path.join(dataRoot, 'postsign-report.json')}`);
} catch (error) {
  console.error(error.stack);
  process.exitCode = 1;
} finally {
  for (const node of started) { try { await rpc(node, 'stop'); } catch {} }
  for (const child of children) {
    if (child.exitCode !== null) continue;
    await Promise.race([new Promise(resolve => child.once('exit', resolve)), new Promise(resolve => setTimeout(resolve, 5000))]);
    if (child.exitCode === null) child.kill();
  }
}
