// Live requirements audit. Fresh regtest nodes and disposable API credentials only.
// This does not change application behavior or existing lab-data/.local files.
import assert from 'node:assert/strict';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { spawn, execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { createServer } from 'node:net';
import http from 'node:http';
import path from 'node:path';
import { createHash } from 'node:crypto';

process.env.LAB_TEST_DATA = `scenario-audit-${Date.now()}`;
const { root, dataRoot, nodes, ports, p2p, rpc, guard, waitFor, fundNode, receivingAddress, address, snapshot } = await import('./bitcoin.mjs');
const { bootstrap } = await import('./experiments.mjs');
const { saveIntent, verifyPsbt } = await import('./intent.mjs');
const children = [], started = [], checks = [], transfers = [], proxyProcesses = [];
const apiPort = 18300, proxyPort = 18380;
const base = `http://127.0.0.1:${apiPort}`, proxyBase = `http://127.0.0.1:${proxyPort}`;
const executable = process.env.LAB_BITCOIND || 'C:\\Program Files\\Bitcoin\\daemon\\bitcoind.exe';
const mitmdump = process.env.LAB_AUDIT_MITMDUMP || '';
const reportFile = path.join(dataRoot, 'scenario-report.json');
const report = { auditedAt: new Date().toISOString(), dataRoot, source: {}, environment: {}, checks, transfers };
let keys, addresses, apiChild, proxyChild, proxyMode = null;
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const runFile = promisify(execFile);
const record = (id, scenario, status, evidence) => { checks.push({ id, scenario, status, evidence }); console.log(`${status.toUpperCase()} ${id}`); };
const safeJson = value => JSON.parse(JSON.stringify(value));

async function portAvailable(port) {
  const probe = createServer();
  await new Promise((resolve, reject) => {
    probe.once('error', () => reject(new Error(`Port ${port} is occupied; existing services were not changed.`)));
    probe.listen(port, '127.0.0.1', () => probe.close(resolve));
  });
}
async function stop(child) {
  if (!child || child.exitCode !== null) return;
  if (process.platform === 'win32') {
    // taskkill cannot enumerate processes in the restricted shell. The portable
    // proxy has an unpacker child; its exact executable is reserved for this run.
    try {
      if (child === proxyChild || proxyProcesses.includes(child)) {
        const quoted = mitmdump.replaceAll("'", "''");
        await runFile('powershell.exe', ['-NoProfile', '-Command', `Get-Process -Name mitmdump -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq '${quoted}' } | Stop-Process -ErrorAction Stop`], { windowsHide: true });
      } else child.kill();
    }
    catch { if (child.exitCode === null) child.kill(); }
  } else child.kill();
  await Promise.race([new Promise(resolve => child.once('exit', resolve)), delay(5000)]);
}
const chainState = async () => (await snapshot()).map(({ id, height, hash, balance, mempool }) => ({ id, height, hash, balance, mempool }));
async function request(endpoint, payload, { role = 'admin', token, route = 'direct' } = {}) {
  const headers = { Authorization: `Bearer ${keys[role]}`, Origin: route === 'reverse' ? proxyBase : base, ...(token ? { 'X-Lab-Session': token } : {}), ...(payload ? { 'Content-Type': 'application/json' } : {}) };
  let requestTraceId = null;
  if (endpoint === 'actions' && payload) {
    const reservation = await request('trace', {}, { role, token, route });
    assert.equal(reservation.status, 200, JSON.stringify(reservation.data));
    requestTraceId = reservation.data.traceId;
    assert.match(requestTraceId, /^EXP-\d{6,}$/);
    assert.equal(reservation.responseTraceId, requestTraceId);
    headers['X-Experiment-ID'] = requestTraceId;
  }
  const target = route === 'reverse' ? proxyBase : base;
  if (route === 'forward') {
    // Browsers use the destination authority, not the proxy listener, as Host.
    headers.Host = new URL(base).host;
    const data = payload ? JSON.stringify(payload) : undefined;
    if (data) headers['Content-Length'] = Buffer.byteLength(data);
    return new Promise((resolve, reject) => {
      const req = http.request({ hostname: '127.0.0.1', port: proxyPort, path: `${base}/api/${endpoint}`, method: payload ? 'POST' : 'GET', headers }, res => {
        let body = '';
        res.setEncoding('utf8'); res.on('data', chunk => { body += chunk; });
        res.on('end', () => { try { resolve({ status: res.statusCode, data: JSON.parse(body), requestTraceId, responseTraceId: res.headers['x-experiment-id'] ?? null }); } catch (error) { reject(error); } });
      });
      req.on('error', reject); req.setTimeout(20000, () => req.destroy(new Error('Proxy request timeout')));
      req.end(data);
    });
  }
  const response = await fetch(`${target}/api/${endpoint}`, { method: payload ? 'POST' : 'GET', headers, ...(payload ? { body: JSON.stringify(payload) } : {}), signal: AbortSignal.timeout(20000) });
  return { status: response.status, data: await response.json(), requestTraceId, responseTraceId: response.headers.get('X-Experiment-ID') };
}
async function login(psbtLab, route = 'direct') {
  const response = await request('session', { psbtLab }, { route });
  assert.equal(response.status, 200, JSON.stringify(response.data));
  return response.data.sessionToken;
}
async function finish(response) {
  assert.equal(response.status, 202, JSON.stringify(response.data));
  assert.match(response.data.traceId, /^EXP-\d{6,}$/);
  assert.equal(response.responseTraceId, response.data.traceId);
  assert.equal(response.requestTraceId, response.data.traceId);
  let result;
  await waitFor(async () => {
    const state = (await request('state')).data;
    result = state.history.find(item => item.id === response.data.id);
    return !!result && state.busy?.id !== result.id;
  }, 'API job did not finish', 45000);
  assert.equal(result.traceId, response.data.traceId);
  assert(result.events.every(event => event.traceId === result.traceId), 'Every saved event must retain its execution ID');
  if (result.evidence) assert.equal(result.evidence.traceId, result.traceId);
  const rpcEvents = result.events.filter(event => event.step === 'rpc');
  assert(rpcEvents.length > 0, 'Actual Core RPC calls must be connected to the execution ID');
  const rpcIds = rpcEvents.map(event => event.data.rpcId);
  assert.equal(new Set(rpcIds).size, rpcIds.length, 'RPC request IDs must be unique within a job');
  for (const event of rpcEvents) {
    assert.equal(typeof event.data.rpcId, 'string');
    assert(event.data.rpcId.includes(result.traceId), 'RPC ID must identify the originating execution');
    assert(nodes.includes(event.data.node));
    assert.equal(typeof event.data.method, 'string');
    assert.equal(typeof event.data.success, 'boolean');
    assert(Number.isFinite(event.data.durationMs) && event.data.durationMs >= 0);
  }
  return result;
}
async function sampleMempools() {
  const samples = []; let done = false;
  const worker = (async () => {
    while (!done) {
      try { samples.push({ at: new Date().toISOString(), nodes: Object.fromEntries(await Promise.all(nodes.map(async node => [node, await rpc(node, 'getrawmempool')]))) }); } catch {}
      await delay(10);
    }
  })();
  return { async end() { done = true; await worker; return samples; } };
}
function assertBalanceEvidence(evidence, before, after) {
  assert(Array.isArray(evidence.balances), 'Persisted balance evidence is missing');
  assert.deepEqual(evidence.balances.map(entry => entry.node).sort(), [...nodes].sort());
  for (const node of nodes) {
    const entry = evidence.balances.find(balance => balance.node === node);
    const initial = before.find(state => state.id === node).balance;
    const final = after.find(state => state.id === node).balance;
    assert([entry.before, entry.after, entry.delta, initial, final].every(Number.isFinite), `${node}: missing numeric balance evidence`);
    assert.equal(Math.round(entry.before * 1e8), Math.round(initial * 1e8), `${node}: saved initial balance`);
    assert.equal(Math.round(entry.after * 1e8), Math.round(final * 1e8), `${node}: saved final balance`);
    assert.equal(Math.round(entry.delta * 1e8), Math.round((final - initial) * 1e8), `${node}: saved balance delta`);
  }
}
function assertBlockedEvidence(job, before) {
  const evidence = job.evidence;
  assert(evidence, 'Rejected send must retain evidence');
  assert.equal(evidence.signingAttempted, false);
  assert.equal(evidence.signed, false);
  assert.equal(evidence.broadcastAttempted, false);
  assert.equal(evidence.submitted, false);
  assert.equal(evidence.blockedBeforeSigning, true);
  assert.equal(evidence.actualTransaction, null);
  assert.equal(evidence.mempoolObservation, null);
  assert.equal(evidence.blockVerified, false);
  assert.equal(evidence.balanceUnchanged, true);
  assertBalanceEvidence(evidence, before, before);
  const steps = job.events.map(event => event.step);
  assert(steps.includes('balances-before') && steps.includes('balances-after'));
  assert(steps.indexOf('balances-before') < steps.indexOf('balances-after'));
}
async function completedTransfer(id, { token, route = 'direct', requestedAddress, actualRecipient, amount = 0.1, intentId }) {
  const before = await chainState();
  const sampler = await sampleMempools();
  let job, samples;
  try {
    job = await finish(await request('actions', { action: 'send', node: 'A', to: requestedAddress, amount, ...(intentId ? { intentId } : {}), confirm: 'REGTEST' }, { token, route }));
  } finally { samples = await sampler.end(); }
  assert.equal(job.status, 'passed', job.error);
  const receipt = job.evidence, sent = await rpc('A', 'gettransaction', [receipt.txid], true);
  const received = await rpc(actualRecipient, 'gettransaction', [receipt.txid], true);
  const decoded = await rpc('A', 'decoderawtransaction', [sent.hex]);
  const psbtSummary = job.events.find(event => event.step === 'psbt-decoded');
  assert.deepEqual(psbtSummary?.data, { node: 'A', available: true }, 'Polling history should advertise the PSBT without repeating its full JSON');
  const psbtResponse = await request(`psbt/${job.traceId}`);
  assert.equal(psbtResponse.status, 200, JSON.stringify(psbtResponse.data));
  assert.equal(psbtResponse.responseTraceId, job.traceId);
  const psbtSnapshot = psbtResponse.data;
  assert.equal(psbtSnapshot.traceId, job.traceId); assert.equal(psbtSnapshot.node, 'A');
  assert(Array.isArray(psbtSnapshot.decoded?.tx?.vout) && Array.isArray(psbtSnapshot.decoded.inputs) && Array.isArray(psbtSnapshot.decoded.outputs), 'Expected the complete Core PSBT result, including input/output metadata');
  assert.deepEqual(psbtSnapshot.decoded.tx.vout, decoded.vout, 'Saved unsigned PSBT outputs must match independently decoded signed transaction outputs');
  const persistedHistory = JSON.parse(await readFile(path.join(dataRoot, 'api', 'history.json'), 'utf8'));
  const savedPsbt = persistedHistory.find(record => record.traceId === job.traceId)?.events.find(event => event.step === 'psbt-decoded');
  assert.equal(savedPsbt?.traceId, job.traceId);
  assert.deepEqual(savedPsbt.data, { node: 'A', decoded: psbtSnapshot.decoded }, 'The complete RPC result must survive history persistence');
  const block = await rpc('A', 'getblock', [receipt.block, 1]);
  const after = await chainState();
  assert(decoded.vout.some(o => o.scriptPubKey.address === addresses[actualRecipient] && Math.round(o.value * 1e8) === Math.round(amount * 1e8)));
  assert.equal(receipt.address, addresses[actualRecipient]);
  assert.equal(receipt.signingAttempted, true);
  assert.equal(receipt.signed, true);
  assert.equal(receipt.broadcastAttempted, true);
  assert.equal(receipt.submitted, true);
  assert.equal(receipt.blockedBeforeSigning, false);
  assert.equal(receipt.blockVerified, true);
  assert.equal(receipt.actualTransaction.source, 'confirmed-transaction');
  assert.equal(receipt.actualTransaction.txid, decoded.txid);
  assert.equal(receipt.actualTransaction.address, addresses[actualRecipient]);
  assert.equal(Math.round(receipt.actualTransaction.amount * 1e8), Math.round(amount * 1e8));
  assert.deepEqual(
    receipt.actualTransaction.outputs.map(output => ({ index: output.index, address: output.address, satoshis: Math.round(output.amount * 1e8) })),
    decoded.vout.map(output => ({ index: output.n, address: output.scriptPubKey.address, satoshis: Math.round(output.value * 1e8) })),
    'Saved actual outputs must match independently decoded confirmed transaction',
  );
  const observation = receipt.mempoolObservation;
  assert.equal(observation.txid, decoded.txid);
  assert.equal(observation.complete, true);
  assert.equal(observation.timedOut, false);
  assert(observation.requiredNodes.includes('A') && observation.requiredNodes.includes(actualRecipient));
  const steps = job.events.map(event => event.step);
  for (const [earlier, later] of [['signed', 'transfer'], ['transfer', 'mempool-observed'], ['mempool-observed', 'blocks'], ['blocks', 'confirmed'], ['confirmed', 'balances-after']]) {
    assert(steps.indexOf(earlier) >= 0 && steps.indexOf(earlier) < steps.indexOf(later), `${earlier} must be recorded before ${later}`);
  }
  const minedAt = job.events.find(event => event.step === 'blocks').at;
  assert(Number.isFinite(Date.parse(observation.observedAt)), 'Missing mempool observation timestamp');
  assert(Date.parse(observation.observedAt) <= Date.parse(minedAt), 'Saved mempool observation must precede mining');
  assert.deepEqual(observation.nodes.map(entry => entry.node).sort(), [...nodes].sort());
  for (const node of ['A', actualRecipient]) {
    const seen = observation.nodes.find(entry => entry.node === node);
    assert.equal(seen?.seen, true, `${node}: missing saved pre-mining observation`);
    assert(Number.isFinite(Date.parse(seen.firstSeenAt)), `${node}: missing first-seen timestamp`);
    assert(Date.parse(seen.firstSeenAt) <= Date.parse(minedAt), `${node}: observation must precede mining`);
  }
  assert.equal(sent.blockhash, receipt.block); assert.equal(received.blockhash, receipt.block);
  assert(block.tx.includes(receipt.txid));
  assert(sent.confirmations >= 1 && received.confirmations >= 1);
  assert(after.every(n => n.hash === receipt.block && n.mempool.length === 0));
  for (const node of nodes) {
    const old = before.find(n => n.id === node), current = after.find(n => n.id === node);
    const expected = old.balance + (node === 'A' ? -amount + sent.fee : node === actualRecipient ? amount : 0);
    assert.equal(Math.round(current.balance * 1e8), Math.round(expected * 1e8));
  }
  assertBalanceEvidence(receipt, before, after);
  assert.equal(receipt.balanceUnchanged, false);
  const saw = Object.fromEntries(nodes.map(node => [node, samples.some(s => s.nodes[node].includes(receipt.txid))]));
  assert.equal(saw.A, true, 'Independent RPC sampler did not observe sender mempool');
  assert.equal(saw[actualRecipient], true, 'Independent RPC sampler did not observe recipient mempool');
  const evidence = { id, route, amount, requestedAddress, actualRecipient, job: safeJson(job), psbtSnapshot: safeJson(psbtSnapshot), rpc: { txid: decoded.txid, outputs: decoded.vout, signaturesPresent: decoded.vin.every(v => v.txinwitness?.length === 2), block: receipt.block, blockContainsTransaction: true, senderConfirmations: sent.confirmations, receiverConfirmations: received.confirmations, fee: -sent.fee }, before, after, preMineMempoolObserved: saw, mempoolSampleCount: samples.length };
  transfers.push(evidence);
  record(id, [1, 2, 4, 6, 7], 'pass', { route, traceId: job.traceId, actualRecipient, txid: receipt.txid, block: receipt.block, confirmations: sent.confirmations, balancesMatch: true, savedActualOutputsMatch: true, completeDecodedPsbtPersistedAndRetrieved: true, blockMembershipVerified: receipt.blockVerified, savedMempoolObservation: observation, preMineMempoolObserved: saw });
  return evidence;
}
async function refusedTransfer(id, token, intentId, to, amount, route = 'direct') {
  const before = await chainState();
  const job = await finish(await request('actions', { action: 'send', node: 'A', to, amount, intentId, confirm: 'REGTEST' }, { token, route }));
  assert.equal(job.status, 'failed');
  assert(job.events.some(e => e.step === 'intent-check' && e.data.matched === false));
  assert.equal(job.events.some(event => event.step === 'psbt-decoded'), false, 'Intent refusal must not invent a PSBT snapshot');
  assert.equal((await request(`psbt/${job.traceId}`)).status, 404);
  assert(!job.events.some(e => ['signed', 'transfer', 'blocks'].includes(e.step)));
  assert.deepEqual(await chainState(), before);
  assertBlockedEvidence(job, before);
  record(id, [5, 6, 7], 'pass', { route, job, noSignedOrBroadcastEvents: true, balancesAndChainsUnchanged: true, savedBeforeAfterBalancesVerified: true, psbtCheckRan: job.events.some(e => e.step === 'psbt-check') });
}
async function startProxy(mode, topology = 'reverse', sessionAttack = false) {
  if (!mitmdump) throw new Error('No official portable mitmdump configured');
  await stop(proxyChild); proxyChild = null;
  await portAvailable(proxyPort);
  const label = `${topology}-${mode}${sessionAttack ? '-login-downgrade' : ''}`;
  let output = '';
  const args = ['--mode', topology === 'reverse' ? `reverse:${base}` : 'regular', '--listen-host', '127.0.0.1', '--listen-port', String(proxyPort), '--set', `confdir=${path.join(dataRoot, 'mitm-conf')}`, '-s', path.join(root, 'attack.py'), '-s', path.join(dataRoot, 'audit-proxy.py'), '-w', path.join(dataRoot, `${label}.mitm`)];
  proxyChild = spawn(mitmdump, args, { windowsHide: true, env: { ...process.env, LAB_ATTACK_ENABLED: mode === 'attack' ? '1' : '0', LAB_ATTACKER_ADDRESS: addresses.C, LAB_ATTACK_FROM: 'A', LAB_AUDIT_FLOW_LOG: path.join(dataRoot, `${label}.jsonl`), LAB_AUDIT_LOGIN_DOWNGRADE: sessionAttack ? '1' : '0' }, stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(proxyChild); proxyProcesses.push(proxyChild);
  proxyChild.stdout.on('data', data => { output += data; }); proxyChild.stderr.on('data', data => { output += data; });
  proxyChild.on('error', error => { output += error.message; });
  await waitFor(async () => {
    if (proxyChild.exitCode !== null) throw new Error(`mitmdump exited (${proxyChild.exitCode}): ${output.slice(-1500)}`);
    if (topology === 'forward') {
      try { return (await request('state', null, { route: 'forward' })).status === 200; } catch { return false; }
    }
    try { return (await fetch(`${proxyBase}/api/state`, { signal: AbortSignal.timeout(2000) })).status === 401; } catch { return false; }
  }, `Proxy did not start: ${label}`, 60000);
  proxyMode = { mode, topology, label };
  console.log(`PROXY ${label}`);
}
async function actualPsbtChecks() {
  const intent = { node: 'A', address: addresses.B, amount: 0.25 };
  const funded = await rpc('A', 'walletcreatefundedpsbt', [[], [{ [addresses.B]: intent.amount }], 0, { fee_rate: 1, replaceable: false }, true], true);
  const decoded = await rpc('A', 'decodepsbt', [funded.psbt]);
  assert(decoded.tx?.vin && decoded.tx?.vout, 'Audit needs the actual v0 funded PSBT input schema');
  verifyPsbt(decoded, intent, funded.changepos);
  assert(funded.changepos >= 0, 'Negative controls require a change output');
  const inputs = decoded.tx.vin.map(({ txid, vout, sequence }) => ({ txid, vout, sequence }));
  const outputs = decoded.tx.vout.map(o => ({ address: o.scriptPubKey.address, value: o.value }));
  const recipientIndex = outputs.findIndex((_, i) => i !== funded.changepos);
  const variants = [];
  for (const kind of ['recipient', 'amount', 'change', 'fee']) {
    const altered = structuredClone(outputs);
    if (kind === 'recipient') altered[recipientIndex].address = addresses.C;
    if (kind === 'amount') { altered[recipientIndex].value += 0.01; altered[funded.changepos].value = Number((altered[funded.changepos].value - 0.01).toFixed(8)); }
    if (kind === 'change') altered[funded.changepos].address = addresses.C;
    if (kind === 'fee') altered[funded.changepos].value = 0.001;
    const rawPsbt = await rpc('A', 'createpsbt', [inputs, altered.map(o => ({ [o.address]: o.value })), decoded.tx.locktime, false]);
    const updated = await rpc('A', 'walletprocesspsbt', [rawPsbt, false, 'ALL', true, false], true);
    const candidate = await rpc('A', 'decodepsbt', [updated.psbt]);
    let accepted = false, reason = null;
    try { verifyPsbt(candidate, intent, funded.changepos); accepted = true; } catch (error) { reason = error.message; }
    const inputValue = candidate.inputs.reduce((total, input) => total + input.witness_utxo.amount, 0);
    const fee = Number((inputValue - candidate.tx.vout.reduce((total, output) => total + output.value, 0)).toFixed(8));
    variants.push({ kind, acceptedByCurrentVerifier: accepted, reason, fee, psbt: updated.psbt, decoded: candidate });
    const missingProtection = ['change', 'fee'].includes(kind);
    assert.equal(accepted, missingProtection, `Unexpected current policy result for ${kind}`);
    record(`psbt-${kind}-negative-control`, 5, missingProtection ? 'fail' : 'pass', { acceptedByCurrentVerifier: accepted, reason, actualFee: fee, actualCorePsbt: true, signed: false, broadcast: false });
  }
  await writeFile(path.join(dataRoot, 'unsigned-psbt-controls.json'), JSON.stringify({ original: { psbt: funded.psbt, decoded }, variants }, null, 2));
}

try {
  await mkdir(dataRoot, { recursive: true });
  report.source.head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  report.source.workingTreeDirty = !!execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' }).trim();
  report.source.hashes = Object.fromEntries(await Promise.all(['server/index.mjs', 'server/bitcoin.mjs', 'server/experiment-trace.mjs', 'server/transfer-evidence.mjs', 'server/intent.mjs', 'server/postsign.mjs', 'attack.py', 'app/App.js'].map(async file => [file, createHash('sha256').update(await readFile(path.join(root, file))).digest('hex')])));
  report.environment.node = process.version;
  await access(executable);
  if (mitmdump) {
    await access(mitmdump);
    const quoted = mitmdump.replaceAll("'", "''");
    if (process.platform === 'win32') {
      const existing = execFileSync('powershell.exe', ['-NoProfile', '-Command', `Get-Process -Name mitmdump -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq '${quoted}' } | Select-Object -ExpandProperty Id; exit 0`], { encoding: 'utf8', windowsHide: true }).trim();
      assert.equal(existing, '', 'The audit proxy executable is already used; it was not changed.');
    }
    report.environment.mitmproxy = execFileSync(mitmdump, ['--version'], { encoding: 'utf8', windowsHide: true }).trim();
  }
  for (const port of [...Object.values(ports), ...Object.values(p2p), apiPort, proxyPort]) await portAvailable(port);
  for (const node of nodes) {
    const directory = path.join(dataRoot, node); await mkdir(directory, { recursive: true });
    await writeFile(path.join(directory, 'bitcoin.conf'), ['regtest=1', 'server=1', 'dbcache=16', 'maxmempool=16', 'maxconnections=16', 'rpcthreads=2', 'par=1', 'discover=0', 'natpmp=0', 'listenonion=0', 'printtoconsole=0', '[regtest]', 'connect=0', 'dnsseed=0', `port=${p2p[node]}`, `bind=127.0.0.1:${p2p[node]}`, `rpcport=${ports[node]}`, 'rpcbind=127.0.0.1', 'rpcallowip=127.0.0.1'].join('\n'));
    const child = spawn(executable, [`-datadir=${directory}`, '-regtest'], { windowsHide: true, stdio: 'ignore' }); children.push(child);
    let error; child.on('error', value => { error = value; });
    await waitFor(async () => { if (error) throw error; if (child.exitCode !== null) throw new Error(`Node ${node} exited: ${child.exitCode}`); try { return (await rpc(node, 'getblockchaininfo')).chain === 'regtest'; } catch { return false; } }, `Node ${node} startup failed`, 30000);
    started.push(node);
  }
  await bootstrap(() => {});
  await waitFor(async () => (await Promise.all(nodes.map(n => rpc(n, 'getpeerinfo')))).every(peers => peers.length > 0), 'Audit peers did not connect');
  await fundNode('A', 10);
  report.environment.core = (await rpc('A', 'getnetworkinfo')).subversion;
  addresses = Object.fromEntries(await Promise.all(nodes.map(async n => [n, await receivingAddress(n)])));
  apiChild = spawn(process.execPath, [path.join(root, 'server', 'index.mjs')], { env: { ...process.env, LAB_TLS: '', LAB_HOST: '127.0.0.1', LAB_PORT: String(apiPort), LAB_SEND_MODE: 'protected', LAB_ORIGINS: proxyBase }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(apiChild); let apiOutput = '';
  apiChild.stdout.on('data', data => { apiOutput += data; }); apiChild.stderr.on('data', data => { apiOutput += data; });
  await waitFor(async () => { if (apiChild.exitCode !== null) throw new Error(`API exited: ${apiOutput}`); try { return (await fetch(`${base}/api/state`)).status === 401; } catch { return false; } }, 'Audit API startup failed', 30000);
  keys = JSON.parse(await readFile(path.join(dataRoot, 'api', 'access.json'), 'utf8'));
  await writeFile(path.join(dataRoot, 'audit-proxy.py'), `import json, os
from mitmproxy import http

def request(flow):
    if os.environ.get('LAB_AUDIT_LOGIN_DOWNGRADE') == '1' and flow.request.host in ('127.0.0.1','localhost') and flow.request.path == '/api/session' and flow.request.method == 'POST':
        body=json.loads(flow.request.get_text())
        body['psbtLab']=False
        flow.request.set_text(json.dumps(body))

def response(flow):
    if flow.request.path not in ('/api/actions','/api/session') or flow.request.method != 'POST': return
    try:
        body=json.loads(flow.request.get_text())
        reply=json.loads(flow.response.get_text())
    except Exception: return
    evidence={'at':flow.request.timestamp_start,'method':flow.request.method,'path':flow.request.path,'status':flow.response.status_code,'action':body.get('action'),'node':body.get('node'),'to':body.get('to'),'amount':body.get('amount'),'intentPresent':'intentId' in body,'psbtLab':body.get('psbtLab'),'jobId':reply.get('id'),'traceId':reply.get('traceId'),'requestTraceId':flow.request.headers.get('X-Experiment-ID'),'responseTraceId':flow.response.headers.get('X-Experiment-ID'),'metadata':flow.metadata.get('http_lab')}
    with open(os.environ['LAB_AUDIT_FLOW_LOG'],'a',encoding='utf8') as f:f.write(json.dumps(evidence)+'\\n')
`);
  const standard = await login(false);
  const staticPage = await fetch(base);
  assert.equal(staticPage.status, 200);
  record('web-export-served', [1, 7], 'pass', { status: staticPage.status, browserInteractionsTested: false });
  await completedTransfer('ordinary-direct-A-to-B', { token: standard, requestedAddress: addresses.B, actualRecipient: 'B' });
  const protectedSession = await login(true);
  const normalIntent = await saveIntent({ node: 'A', address: addresses.B, amount: 0.1 });
  await completedTransfer('protected-direct-A-to-B', { token: protectedSession, requestedAddress: addresses.B, actualRecipient: 'B', intentId: normalIntent });
  const wrongIntent = await saveIntent({ node: 'A', address: addresses.B, amount: 0.1 });
  await refusedTransfer('protected-direct-recipient-tamper', protectedSession, wrongIntent, addresses.C, 0.1);
  await refusedTransfer('protected-direct-amount-tamper', protectedSession, wrongIntent, addresses.B, 0.2);
  const beforeReplay = await chainState();
  const replay = await finish(await request('actions', { action: 'send', node: 'A', to: addresses.B, amount: 0.1, intentId: normalIntent, confirm: 'REGTEST' }, { token: protectedSession }));
  assert.equal(replay.status, 'failed'); assert(!replay.events.some(e => e.step === 'signed')); assert.deepEqual(await chainState(), beforeReplay);
  assertBlockedEvidence(replay, beforeReplay);
  record('trusted-intent-replay-blocked', [5, 7], 'pass', { job: replay, balancesUnchanged: true, savedBeforeAfterBalancesVerified: true });
  await actualPsbtChecks();
  if (mitmdump) {
    await startProxy('observe');
    const observed = await login(false, 'reverse');
    await completedTransfer('mitm-observe-original-B', { token: observed, route: 'reverse', requestedAddress: addresses.B, actualRecipient: 'B' });
    await startProxy('attack');
    const attacked = await login(false, 'reverse');
    await completedTransfer('mitm-attack-B-request-C-output', { token: attacked, route: 'reverse', requestedAddress: addresses.B, actualRecipient: 'C' });
    const checked = await login(true, 'reverse');
    const id = await saveIntent({ node: 'A', address: addresses.B, amount: 0.1 });
    await refusedTransfer('mitm-attack-protected-blocked', checked, id, addresses.B, 0.1, 'reverse');
    await startProxy('attack', 'forward');
    const forward = await login(false, 'forward');
    await completedTransfer('mitm-forward-protocol-B-to-C', { token: forward, route: 'forward', requestedAddress: addresses.B, actualRecipient: 'C' });
    await startProxy('attack', 'reverse', true);
    const downgraded = await login(true, 'reverse');
    const actualSession = (await request('state', null, { token: downgraded })).data;
    assert.equal(actualSession.psbtLab, false);
    await completedTransfer('mitm-login-mode-downgrade', { token: downgraded, route: 'reverse', requestedAddress: addresses.B, actualRecipient: 'C' });
    record('http-login-mode-not-integrity-protected', 5, 'fail', { requestedCheckbox: true, serverSessionCheckbox: actualSession.psbtLab, actualMode: actualSession.sendMode, attackerScope: 'additional audit addon changes login; shipped attack.py only changes send destination' });
    await stop(proxyChild); proxyChild = null;
    const flowFiles = ['reverse-observe', 'reverse-attack', 'forward-attack', 'reverse-attack-login-downgrade'];
    const finalHistory = (await request('state')).data.history;
    for (const file of flowFiles) {
      const flows = (await readFile(path.join(dataRoot, `${file}.jsonl`), 'utf8')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
      report[`${file}-flows`] = flows;
      for (const flow of flows.filter(flow => flow.action === 'send')) {
        const job = finalHistory.find(job => job.id === flow.jobId);
        assert(job, 'Captured proxy response must identify a saved server job');
        assert.match(flow.traceId, /^EXP-\d{6,}$/);
        assert.equal(flow.requestTraceId, flow.traceId);
        assert.equal(flow.responseTraceId, flow.traceId);
        assert.equal(flow.traceId, job.traceId);
        assert.equal(flow.metadata?.trace_id, flow.traceId);
        assert.equal(flow.metadata?.job_id, job.id);
        assert(job.events.some(event => event.step === 'rpc' && event.traceId === flow.traceId));
      }
    }
    record('proxy-job-history-correlation', 4, 'pass', { flowLogs: flowFiles, serverJobIdsInCapturedResponses: true, automaticProductCorrelation: true, commonTraceIdsInRequestResponseProxyHistoryAndRpc: true, pcapTested: false });
  } else record('actual-mitmproxy-run', [2, 4, 5], 'unverified', { reason: 'No runnable mitmdump supplied; direct HTTP/Core tests do not replace proxy tests.' });
  const beforePostsign = await chainState();
  const prepared = await finish(await request('actions', { action: 'postsign-prepare', amount: 1, confirm: 'REGTEST' }, { token: standard }));
  assert.equal(prepared.status, 'passed', prepared.error);
  const experimentId = prepared.evidence.id;
  const mutated = await finish(await request('actions', { action: 'postsign-mutate', experimentId, confirm: 'REGTEST' }, { token: standard }));
  assert.equal(mutated.status, 'passed', mutated.error);
  const verified = await finish(await request('actions', { action: 'postsign-verify', experimentId, confirm: 'REGTEST' }, { token: standard }));
  assert.equal(verified.status, 'passed', verified.error); assert.equal(verified.evidence.outcome, 'signature-rejected');
  assert.equal(verified.evidence.signaturesPreserved, true); assert.equal(verified.evidence.broadcast, false);
  assert.deepEqual(await chainState(), beforePostsign);
  record('post-sign-three-step-real-api-core', 6, 'pass', { prepared: prepared.evidence, mutated: mutated.evidence, verified: verified.evidence, balancesChainsAndMempoolsUnchanged: true });
  let tlsError;
  try { await fetch(`https://127.0.0.1:${apiPort}/api/state`, { signal: AbortSignal.timeout(4000) }); } catch (error) { tlsError = error.cause?.code || error.message; }
  assert(tlsError);
  record('http-listener-does-not-silently-enable-tls', 3, 'pass', { tlsExplicitlyDisabled: true, actualTlsConnectionError: tlsError, certificateComparisonTestedHere: false, dedicatedHttpsAuditRequired: true });
  report.completed = true;
} catch (error) {
  report.completed = false; report.executionError = error.stack; console.error(error.stack); process.exitCode = 1;
} finally {
  await stop(proxyChild); await stop(apiChild);
  for (const node of started) { try { await rpc(node, 'stop'); } catch {} }
  for (const child of children) await stop(child);
  report.finishedAt = new Date().toISOString();
  await mkdir(dataRoot, { recursive: true });
  await writeFile(reportFile, JSON.stringify(report, null, 2));
  console.log(`AUDIT REPORT ${reportFile}`);
}
