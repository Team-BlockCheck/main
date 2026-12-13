import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { root, dataRoot, nodes, snapshot, guard, rpc, connect, sync, mine, fundNode, zeroNodeBalance, address, receivingAddress } from './bitcoin.mjs';
import { scenarios, runScenario, bootstrap } from './experiments.mjs';
import { loadIntent, consumeIntent, verifyChangeOwnership, psbtOutputs as decodeOutputs } from './intent.mjs';
import { readSendMode, inspectBeforeSigning } from './send-policy.mjs';
import { preparePostsign, mutatePostsign, verifyPostsign, publicPostsign } from './postsign.mjs';
import { transactionEvidence, sameOutputs, balanceChanges, observeMempools } from './transfer-evidence.mjs';
import { createTraceAllocator, traceIdPattern, withTrace, currentTraceId } from './experiment-trace.mjs';
import { compareTransport } from './transport-lab.mjs';

const tlsEnabled = process.env.LAB_TLS === '1';
const sendMode = readSendMode(process.env.LAB_SEND_MODE);
const host = process.env.LAB_HOST || '127.0.0.1';

if (sendMode === 'vulnerable' && !['127.0.0.1','localhost','::1'].includes(host)) {
  throw new Error('Vulnerable comparison mode is restricted to loopback.');
}

const local = process.env.LAB_TEST_DATA ? path.join(dataRoot, 'api') : path.join(root, '.local');
await mkdir(local, { recursive: true });

const keyFile = path.join(local, 'access.json');
const historyFile = path.join(local, 'history.json');
const execFileAsync = promisify(execFile);

let keys;
try {
  keys = JSON.parse(await readFile(keyFile, 'utf8'));
} catch (e) {
  if (e.code !== 'ENOENT') throw e;
  keys = Object.fromEntries(['admin', ...nodes].map(role => [role, randomBytes(32).toString('hex')]));
  await writeFile(keyFile, JSON.stringify(keys, null, 2), { mode: 0o600 });
}

let history = [];
try {
  history = JSON.parse(await readFile(historyFile, 'utf8'));
} catch (e) {
  if (e.code !== 'ENOENT') throw e;
}

let busy = null;
const allocateTrace = createTraceAllocator(local, history);
const traceReservations = new Map();
const traceLifetime = 15 * 60 * 1000;
const limit = 16384;

// The login selection belongs to one authenticated browser session, never the server.
const sessions = new Map();

// HTTP comparisons must never carry a reusable administrator credential.
// Each token exists only for one comparison and only authorizes the echo route.
const transportProbes = new Map();

const postsignActions = ['postsign-prepare', 'postsign-mutate', 'postsign-verify'];
const psbtActions = ['psbt-mutation-test'];
const postsignLifetime = 15 * 60 * 1000;

const postsignSummary = draft => draft
  ? { ...publicPostsign(draft), expired: Date.now() - new Date(draft.createdAt).getTime() >= postsignLifetime }
  : null;

function roleFor(req) {
  const token = (req.headers.authorization || '').replace(/^Bearer /, '');
  for (const [role, key] of Object.entries(keys)) {
    const a = Buffer.from(token), b = Buffer.from(key);
    if (a.length === b.length && timingSafeEqual(a, b)) return role;
  }
  return null;
}

function assert(ok, message, status = 400) {
  if (!ok) throw Object.assign(new Error(message), { status });
}

function sessionFor(req, role) {
  const token = req.headers['x-lab-session'];
  if (token === undefined) return null;
  const session = typeof token === 'string' ? sessions.get(token) : null;
  assert(session && session.role === role, '접속 정보가 유효하지 않습니다. 로그아웃한 뒤 다시 접속하세요.', 401);
  return session;
}

async function body(req) {
  let data = '';
  for await (const chunk of req) {
    data += chunk;
    assert(Buffer.byteLength(data) <= limit, '요청 크기 초과', 413);
  }
  try {
    return JSON.parse(data || '{}');
  } catch {
    throw Object.assign(new Error('잘못된 JSON'), { status: 400 });
  }
}

async function resetLab() {
  const windowsRoot = process.env.SystemRoot || 'C:\\Windows';
  const powerShell = path.join(windowsRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  await execFileAsync(powerShell, [
    '-NoProfile', '-ExecutionPolicy', 'Bypass',
    '-File', path.join(root, 'lab.ps1'), 'Reset'
  ], {
    cwd: root,
    windowsHide: true,
    timeout: 120000,
    maxBuffer: 1024 * 1024
  });
  return { reset: true, nodes: await snapshot() };
}

async function reserveTrace(role, session) {
  const now = Date.now();
  for (const [id, reservation] of traceReservations) {
    if (now - reservation.createdAt >= traceLifetime) traceReservations.delete(id);
  }
  const traceId = await allocateTrace();
  traceReservations.set(traceId, { role, session, createdAt: Date.now() });
  return traceId;
}

async function claimTrace(traceId, role, session) {
  if (traceId === undefined) return allocateTrace();

  assert(typeof traceId === 'string' && traceIdPattern.test(traceId), '실행 ID 형식이 올바르지 않습니다.');

  const reservation = traceReservations.get(traceId);

  assert(
    reservation &&
    reservation.role === role &&
    reservation.session === session &&
    Date.now() - reservation.createdAt < traceLifetime,
    '현재 접속에서 예약한 새 실행 ID가 필요합니다.',
    409
  );

  traceReservations.delete(traceId);
  return traceId;
}

async function launch(kind, role, task, {
  clearHistory = false,
  jobSendMode = sendMode,
  psbtLab = true,
  requestTraceId,
  session
} = {}) {
  assert(!busy, '다른 작업이 실행 중입니다.', 409);

  const traceId = await claimTrace(requestTraceId, role, session);

  assert(!busy, '다른 작업이 실행 중입니다.', 409);

  const record = {
    id: randomBytes(8).toString('hex'),
    traceId,
    kind,
    role,
    sendMode: jobSendMode,
    psbtLab,
    startedAt: new Date().toISOString(),
    status: 'running',
    events: []
  };

  busy = record;

  const log = (step, data) => record.events.push({
    at: new Date().toISOString(),
    traceId,
    step,
    data
  });

  setImmediate(async () => {
    try {
      record.evidence = await withTrace(traceId, log, () => task(log));
      record.status = 'passed';
    } catch (e) {
      record.status = 'failed';
      record.error = e.message;
      if (e.evidence) record.evidence = e.evidence;
    } finally {
      if (record.evidence && typeof record.evidence === 'object' && !Array.isArray(record.evidence)) {
        record.evidence.traceId = traceId;
      }

      record.endedAt = new Date().toISOString();

      if (clearHistory && record.status === 'passed') {
        history = [];
      } else {
        history.unshift(record);
        history = history.slice(0, 50);
      }

      try {
        await writeFile(historyFile, JSON.stringify(history, null, 2));
      } catch {
        record.persistenceError = '결과 파일 저장 실패. 화면의 JSON을 별도로 저장하세요.';
      }

      busy = null;
    }
  });

  return { id: record.id, traceId };
}
function visibleRecord(record) {
  // Keep the full RPC result on disk, and fetch it only when a user opens it.
  // The dashboard polls state every three seconds.
  return { ...record, events: record.events?.map(event => event.step === 'psbt-decoded'
    ? { ...event, data: { node: event.data?.node, available: event.data?.decoded !== undefined } }
    : event) };
}
function send(res, status, data) {
  const traceId = res.getHeader('X-Experiment-ID');

  if (traceId && data && typeof data === 'object' && !Array.isArray(data)) {
    data = { ...data, traceId };
  }

  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });

  res.end(JSON.stringify(data));
}

const origins = new Set((process.env.LAB_ORIGINS || '').split(',').filter(Boolean));

const handler = async (req, res) => {
  try {
    const origin = req.headers.origin;
    const ownOrigin = origin && origin === `${req.socket.encrypted ? 'https' : 'http'}://${req.headers.host}`;

    if (origin && !ownOrigin) {
      assert(origins.has(origin), '허용되지 않은 Origin', 403);
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }

    res.setHeader('Access-Control-Expose-Headers', 'X-Experiment-ID');

    if (req.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Lab-Session, X-Experiment-ID');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.writeHead(204);
      res.end();
      return;
    }

    const url = new URL(req.url, 'http://localhost');

    if (!url.pathname.startsWith('/api/')) {
      assert(req.method === 'GET', 'Method not allowed', 405);

      const dist = path.join(root, 'app', 'dist');
      let file = path.resolve(dist, `.${decodeURIComponent(url.pathname)}`);

      assert(file.startsWith(dist + path.sep) || file === dist, '잘못된 경로', 403);

      try {
        if (!(await stat(file)).isFile()) file = path.join(dist, 'index.html');
      } catch {
        file = path.join(dist, 'index.html');
      }

      let content;

      try {
        content = await readFile(file);
      } catch {
        send(res, 503, { error: '웹 빌드가 없습니다. npm run build를 실행하세요.' });
        return;
      }

      const types = {
        '.html': 'text/html; charset=utf-8',
        '.js': 'application/javascript',
        '.css': 'text/css',
        '.json': 'application/json',
        '.png': 'image/png',
        '.ico': 'image/x-icon',
        '.ttf': 'font/ttf'
      };

      res.writeHead(200, {
        'Content-Type': types[path.extname(file)] || 'application/octet-stream',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer'
      });

      res.end(content);
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/transport-probe') {
      assert(tlsEnabled, '3번 HTTPS 비교 서버를 먼저 실행하세요.');

      const token = (req.headers.authorization || '').replace(/^Bearer /, '');
      const probe = transportProbes.get(token);

      assert(
        probe && Date.now() - probe.createdAt < 60000 && probe.requests < 4,
        '유효한 통신 비교 요청이 아닙니다.',
        401
      );

      assert(
        ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress),
        '로컬 통신 비교 요청만 허용합니다.',
        403
      );

      const requestTrace = req.headers['x-experiment-id'];

      assert(
        requestTrace === undefined || requestTrace === probe.traceId,
        '통신 비교 실행 ID가 일치하지 않습니다.'
      );

      probe.requests++;

      const input = await body(req);

      assert(
        input &&
        input.action === 'send' &&
        input.node === 'A' &&
        input.confirm === 'REGTEST' &&
        typeof input.to === 'string' &&
        input.to.startsWith('bcrt1') &&
        input.to.length <= 100 &&
        input.amount === 1,
        '실습용 통신 비교 요청이 올바르지 않습니다.'
      );

      res.setHeader('X-Experiment-ID', probe.traceId);

      send(res, 200, {
        probeOnly: true,
        received: {
          node: input.node,
          to: input.to,
          amount: input.amount
        },
        encrypted: !!req.socket.encrypted,
        tlsProtocol: req.socket.getProtocol?.() || null
      });

      return;
    }

    const role = roleFor(req);
    assert(role, '접속 키가 필요합니다.', 401);

    const session = sessionFor(req, role);
    const psbtLab = session?.psbtLab ?? true;

    const requestSendMode = session
      ? (psbtLab ? 'protected' : 'standard')
      : sendMode;

    if (req.method === 'POST' && url.pathname === '/api/session') {
      const input = await body(req);

      assert(input && typeof input.psbtLab === 'boolean', '실습 선택 값이 올바르지 않습니다.');

      const sessionToken = randomBytes(32).toString('hex');

      sessions.set(sessionToken, {
        role,
        psbtLab: input.psbtLab
      });

      send(res, 200, {
        sessionToken,
        psbtLab: input.psbtLab
      });

      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/trace') {
      await body(req);

      const traceId = await reserveTrace(role, session);

      res.setHeader('X-Experiment-ID', traceId);
      send(res, 200, { traceId });
      return;
    }

    if (req.method === 'GET' && url.pathname.startsWith('/api/psbt/')) {
      const traceId = url.pathname.slice('/api/psbt/'.length);

      assert(traceIdPattern.test(traceId), '저장된 PSBT 원문이 없습니다.', 404);

      const record = busy?.traceId === traceId
        ? busy
        : history.find(entry => entry.traceId === traceId);

      assert(record, '저장된 PSBT 원문이 없습니다.', 404);
      assert(role === 'admin' || record.role === role, '다른 계정의 PSBT 원문을 조회할 수 없습니다.', 403);

      const snapshot = record.events?.find(event => event.step === 'psbt-decoded');

      assert(
        snapshot?.data?.decoded !== undefined,
        '이 기록에는 PSBT 원문이 없습니다. PSBT 생성 전에 중단됐거나 원문 저장 기능을 추가하기 전 기록입니다.',
        404
      );

      res.setHeader('X-Experiment-ID', traceId);

      send(res, 200, {
        traceId,
        node: snapshot.data.node,
        decoded: snapshot.data.decoded
      });

      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/state') {
      const status = await snapshot();

      const recipientAddresses = Object.fromEntries(
        await Promise.all(nodes.map(async n => {
          try {
            return [n, await receivingAddress(n)];
          } catch {
            return [n, null];
          }
        }))
      );

      const visibleNodes = role === 'admin'
        ? status
        : status.filter(n => n.id === role).map(({ id, online, active, balance, error }) => ({
            id, online, active, balance, error
          }));

      send(res, 200, {
        role,
        nodes: visibleNodes,
        recipientAddresses,
        scenarios,
        sendMode: requestSendMode,
        psbtLab,
        transport: {
          enabled: tlsEnabled && !!secureServer?.listening
        },
        busy: busy && (role === 'admin' || busy.role === role)
          ? visibleRecord(busy)
          : busy
            ? { status: 'running', kind: '다른 사용자의 작업', events: [] }
            : null,
        history: (role === 'admin' ? history : history.filter(r => r.role === role)).map(visibleRecord),
        postsign: role === 'admin' && session && !psbtLab
          ? postsignSummary(session.postsign)
          : null
      });

      return;
    }

    assert(req.method === 'POST' && url.pathname === '/api/actions', '찾을 수 없는 API', 404);

    const requestTraceId = req.headers['x-experiment-id'];

    if (requestTraceId !== undefined) {
      assert(typeof requestTraceId === 'string' && traceIdPattern.test(requestTraceId), '실행 ID 형식이 올바르지 않습니다.');
      res.setHeader('X-Experiment-ID', requestTraceId);
    }

    const input = await body(req);

    assert(input.confirm === 'REGTEST', '실행 확인이 필요합니다.');

    const adminActions = [
      'bootstrap', 'experiment', 'recover', 'fund', 'zero', 'reset',
      'transport-compare', ...postsignActions, ...psbtActions
    ];

    if (adminActions.includes(input.action)) {
      assert(role === 'admin', '관리자 권한이 필요합니다.', 403);
    }

    assert([...adminActions, 'send'].includes(input.action), '허용되지 않은 동작');

    if (psbtActions.includes(input.action)) {
      assert(session && psbtLab, 'PSBT 실습을 체크하고 관리자 계정으로 다시 접속하세요.', 403);
      assert(
        typeof input.intentId === 'string' && /^[a-f0-9]{32}$/.test(input.intentId),
        '로컬에서 생성한 신뢰된 송금 의도 ID가 필요합니다.'
      );
    }

    if (input.action === 'experiment') {
      assert(scenarios.some(s => s.id === input.scenario), '알 수 없는 시나리오');
    }

    if (['send', 'fund', 'zero'].includes(input.action)) {
      assert(nodes.includes(input.node), '알 수 없는 노드');
    }

    if (input.action === 'send') {
      assert(role === 'admin' || role === input.node, '다른 노드의 지갑을 사용할 수 없습니다.', 403);
      assert(typeof input.to === 'string' && input.to.length <= 100, '수신 지갑 주소를 입력하세요.');

      if (psbtLab) {
        assert(
          typeof input.intentId === 'string' && /^[a-f0-9]{32}$/.test(input.intentId),
          '로컬에서 생성한 신뢰된 송금 의도 ID가 필요합니다.'
        );
      }

      assert(
        typeof input.amount === 'number' &&
        Number.isFinite(input.amount) &&
        input.amount >= 0.00001 &&
        input.amount <= 10,
        '송금액은 0.00001~10 BTC'
      );
    }

    let postsignDraft;

    if (postsignActions.includes(input.action)) {
      assert(session && !psbtLab, 'PSBT 실습을 체크하지 않고 관리자 계정으로 다시 접속하세요.', 403);

      if (input.action === 'postsign-prepare') {
        assert(
          typeof input.amount === 'number' &&
          Number.isFinite(input.amount) &&
          input.amount >= 0.00001 &&
          input.amount <= 10,
          '실습 금액은 0.00001~10 BTC입니다.'
        );
      } else {
        postsignDraft = session.postsign;

        assert(
          postsignDraft && input.experimentId === postsignDraft.id,
          '현재 접속에서 원본 거래를 먼저 준비하세요.',
          409
        );

        assert(
          !postsignSummary(postsignDraft).expired,
          '준비한 거래의 유효기간이 지났습니다. 원본 거래를 다시 준비하세요.',
          409
        );

        const requiredStage = input.action === 'postsign-mutate' ? 'prepared' : 'mutated';

        assert(
          postsignDraft.stage === requiredStage,
          input.action === 'postsign-mutate'
            ? '새 원본 거래를 준비한 뒤 수신 주소를 변경하세요.'
            : '수신 주소를 변경한 뒤 검증 결과를 비교하세요.',
          409
        );
      }
    }

    const job = await launch(
      input.action === 'experiment' ? input.scenario : input.action,
      role,
      async log => {
        if (input.action === 'reset') {
          const result = await resetLab();
          for (const connection of sessions.values()) delete connection.postsign;
          return result;
        }

        await guard();

        if (postsignActions.includes(input.action)) {
          const draft = input.action === 'postsign-prepare'
            ? await preparePostsign({ amount: input.amount })
            : input.action === 'postsign-mutate'
              ? await mutatePostsign(postsignDraft)
              : await verifyPostsign(postsignDraft);

          session.postsign = draft;

          const result = postsignSummary(draft);
          log('postsign-result', result);

          assert(
            input.action !== 'postsign-verify' || draft.outcome === 'signature-rejected',
            '서명 검증 실패로 인한 거부를 확인하지 못했습니다. 원본 검사 결과와 거부 사유를 확인하고 원본 거래를 다시 준비하세요.',
            409
          );

          return result;
        }

        if (input.action === 'psbt-mutation-test') {
          // Deliberately create a real Core PSBT for C while the separately stored
          // local intent still names B. This isolates the PSBT-output check from
          // the earlier HTTP intent check. It never signs or broadcasts the PSBT.

          const intent = await loadIntent(input.intentId);
          const expectedB = await receivingAddress('B');

          assert(
            intent.node === 'A' && intent.address === expectedB,
            '이 실습에는 노드 A → 노드 B로 발급한 원본 송금 의도가 필요합니다.',
            409
          );

          const attacker = await receivingAddress('C');

          assert(
            attacker && attacker !== intent.address,
            '노드 C의 공격자 주소를 확인할 수 없습니다.',
            409
          );

          const funded = await rpc(
            'A',
            'walletcreatefundedpsbt',
            [
              [],
              [{ [attacker]: intent.amount }],
              0,
              { fee_rate: 1, replaceable: false },
              true
            ],
            true
          );

          const decoded = await rpc('A', 'decodepsbt', [funded.psbt]);

          log('psbt-decoded', {
            node: 'A',
            decoded: structuredClone(decoded)
          });

          const outputs = decodeOutputs(decoded);

          assert(
            Number.isInteger(funded.changepos) &&
            funded.changepos >= -1 &&
            funded.changepos < outputs.length &&
            outputs.length <= 2,
            'PSBT 출력 개수 또는 거스름돈 위치가 올바르지 않습니다.'
          );

          log('psbt-mutation-plan', {
            intended: {
              node: intent.node,
              address: intent.address,
              amount: intent.amount
            },
            psbt: {
              address: outputs.find((o, i) => i !== funded.changepos)?.scriptPubKey.address,
              amount: outputs.find((o, i) => i !== funded.changepos)?.value
            },
            changePosition: funded.changepos,
            fee: funded.fee
          });

          log('psbt-outputs', {
            outputs: outputs.map((o, index) => ({
              address: o.scriptPubKey.address,
              amount: o.value,
              change: index === funded.changepos
            })),
            fee: funded.fee
          });

          await verifyChangeOwnership('A', decoded, funded.changepos, log);
          let rejected = false;

          try {
            inspectBeforeSigning(
              'protected',
              'psbt',
              intent,
              { decoded, changePosition: funded.changepos },
              log
            );
          } catch (error) {
            if (error.code !== 'PSBT_OUTPUT_MISMATCH') throw error;
            rejected = true;
          }

          assert(
            rejected,
            '변조된 PSBT 출력이 거부되지 않았습니다. 서명 차단을 확인할 수 없습니다.',
            409
          );

          const result = {
            outcome: 'psbt-output-rejected',
            detected: true,
            intendedAddress: intent.address,
            psbtAddress: outputs.find((o, i) => i !== funded.changepos)?.scriptPubKey.address,
            amount: intent.amount,
            signingAttempted: false,
            signed: false,
            broadcastAttempted: false,
            submitted: false,
            blockedBeforeSigning: true,
            failureStage: 'psbt',
            balanceUnchanged: true,
            intentConsumed: false
          };

          log('psbt-mutation-result', result);
          return result;
        }

        if (input.action === 'transport-compare') {
          assert(
            tlsEnabled && secureServer?.listening,
            'start-transport-lab.ps1로 서버를 실행하세요.'
          );

          const proxyPort = Number(process.env.LAB3_PROXY_PORT || 18080);

          assert(
            Number.isInteger(proxyPort) && proxyPort > 0 && proxyPort <= 65535,
            '프록시 포트 오류'
          );

          const token = randomBytes(32).toString('hex');

          transportProbes.set(token, {
            traceId: currentTraceId(),
            createdAt: Date.now(),
            requests: 0
          });

          try {
            const result = await compareTransport({
              httpPort: server.address().port,
              httpsPort: secureServer.address().port,
              proxyPort,
              ca: await readFile(path.join(local, 'tls', 'server-cert.pem')),
              token,
              traceId: currentTraceId(),
              recipient: await receivingAddress('B'),
              attacker: await receivingAddress('C')
            });

            log('transport-result', result);

            if (result.outcome !== 'verified') {
              throw Object.assign(
                new Error('일부 비교가 미완료입니다. 결과 상세의 오류와 서버, 프록시 실행 상태를 확인하세요.'),
                { evidence: result }
              );
            }

            return result;
          } finally {
            transportProbes.delete(token);
          }
        }

        if (input.action === 'bootstrap') return bootstrap(log);
        if (input.action === 'experiment') return runScenario(input.scenario, log);

        if (input.action === 'recover') {
          await connect();
          await sync();
          return snapshot();
        }

        if (input.action === 'fund') {
          await connect();
          await sync();
          const result = await fundNode(input.node, 10);
          log('funding', result);
          return result;
        }

        if (input.action === 'zero') {
          await connect();
          await sync();
          const result = await zeroNodeBalance(input.node);
          log('balance-reset', result);
          return result;
        }

        const dest = input.to;

        const evidence = {
          mode: requestSendMode,
          psbtLab,
          from: input.node,
          requestAddress: dest,
          requestAmount: input.amount,
          intendedAddress: null,
          intendedAmount: null,
          intentMatched: null,
          psbtMatched: null,
          signingAttempted: false,
          signed: false,
          broadcastAttempted: false,
          submitted: false,
          blockedBeforeSigning: false,
          failureStage: null,
          actualTransaction: null,
          mempoolObservation: null,
          blockVerified: false,
          balances: [],
          balanceUnchanged: null
        };

        let balancesBefore = [];
        let stage = 'intent';

        try {
          balancesBefore = await snapshot();

          log('balances-before', balancesBefore.map(n => ({
            node: n.id,
            balance: n.balance ?? null
          })));

          const intent = psbtLab ? await loadIntent(input.intentId) : null;

          evidence.intendedAddress = intent?.address ?? null;
          evidence.intendedAmount = intent?.amount ?? null;

          evidence.intentMatched = intent
            ? intent.node === input.node &&
              intent.address === dest &&
              Math.round(intent.amount * 1e8) === Math.round(input.amount * 1e8)
            : null;

          log('transfer-plan', {
            mode: requestSendMode,
            psbtLab,
            intended: intent
              ? { from: intent.node, address: intent.address, amount: intent.amount }
              : null,
            requested: { from: input.node, address: dest, amount: input.amount }
          });

          if (psbtLab) {
            inspectBeforeSigning(
              requestSendMode,
              'intent',
              intent,
              { node: input.node, to: dest, amount: input.amount },
              log
            );
          }

          stage = 'address-validation';

          const validation = await rpc(input.node, 'validateaddress', [dest]);

          assert(
            validation.isvalid && validation.iswitness,
            '올바른 Regtest SegWit 주소가 아닙니다.'
          );

          const recipientAddresses = Object.fromEntries(
            await Promise.all(nodes.map(async n => [n, await receivingAddress(n)]))
          );

          const recipientNode = nodes.find(n => recipientAddresses[n] === dest) || null;

          assert(recipientNode !== input.node, '자기 노드로 송금할 수 없습니다.');

          stage = 'psbt';

          const funded = await rpc(
            input.node,
            'walletcreatefundedpsbt',
            [
              [],
              [{ [dest]: input.amount }],
              0,
              { fee_rate: 1, replaceable: false },
              true
            ],
            true
          );

          const decoded = await rpc(input.node, 'decodepsbt', [funded.psbt]);

          log('psbt-decoded', {
            node: input.node,
            decoded: structuredClone(decoded)
          });

          const verification = psbtLab
            ? inspectBeforeSigning(
                requestSendMode,
                'psbt',
                intent,
                { decoded, changePosition: funded.changepos },
                log
              )
            : null;

          evidence.psbtMatched = verification?.matched ?? null;
          if (psbtLab) await verifyChangeOwnership(input.node, decoded, funded.changepos, log);

          const outputs = decodeOutputs(decoded);

          assert(
            Number.isInteger(funded.changepos) &&
            funded.changepos >= -1 &&
            funded.changepos < outputs.length &&
            outputs.length <= 2,
            'PSBT 출력 개수 또는 거스름돈 위치가 올바르지 않습니다.'
          );

          log('psbt-outputs', {
            outputs: outputs.map((o, index) => ({
              address: o.scriptPubKey.address,
              amount: o.value,
              change: index === funded.changepos
            })),
            fee: funded.fee
          });

          if (verification?.matched && requestSendMode === 'protected') {
            log('psbt-verified', verification);
          }

          stage = 'sign';

          if (psbtLab) await consumeIntent(input.intentId);

          evidence.signingAttempted = true;

          const signed = await rpc(
            input.node,
            'walletprocesspsbt',
            [funded.psbt],
            true
          );

          assert(signed.complete, 'PSBT 서명이 완료되지 않았습니다.');

          evidence.signed = true;

          const finalized = await rpc(
            input.node,
            'finalizepsbt',
            [signed.psbt]
          );

          assert(finalized.complete && finalized.hex, 'PSBT 최종 거래 생성 실패');

          stage = 'signed-transaction';

          const actual = transactionEvidence(
            await rpc(input.node, 'decoderawtransaction', [finalized.hex]),
            funded.changepos,
            'finalized-transaction'
          );

          evidence.actualTransaction = actual;

          Object.assign(evidence, {
            txid: actual.txid,
            address: actual.address,
            amount: actual.amount,
            to: nodes.find(n => recipientAddresses[n] === actual.address) || null
          });

          log('signed', {
            mode: requestSendMode,
            psbtLab,
            signedRecipient: actual.address,
            amount: actual.amount,
            txid: actual.txid
          });

          assert(
            actual.address === dest &&
            Math.round(actual.amount * 1e8) === Math.round(input.amount * 1e8),
            '서명된 거래의 수신 주소 또는 금액이 서버가 받은 요청과 다릅니다. 전송을 중단합니다.'
          );

          stage = 'broadcast';

          evidence.broadcastAttempted = true;

          const txid = await rpc(
            input.node,
            'sendrawtransaction',
            [finalized.hex]
          );

          assert(
            txid === actual.txid,
            '노드가 반환한 거래 ID가 서명된 거래와 다릅니다.'
          );

          evidence.submitted = true;
          evidence.txid = txid;

          log('transfer', {
            from: input.node,
            to: evidence.to,
            address: actual.address,
            amount: actual.amount,
            txid
          });

          stage = 'mempool';

          evidence.mempoolObservation = await observeMempools(
            txid,
            [...new Set([input.node, recipientNode].filter(Boolean))]
          );

          log('mempool-observed', evidence.mempoolObservation);

          stage = 'confirm';

          const generatedBlock = (await mine(input.node, 1)).at(-1);

          log('blocks', [generatedBlock]);

          await sync(generatedBlock);

          const sent = await rpc(input.node, 'gettransaction', [txid], true);

          assert(
            sent.confirmations >= 1 &&
            typeof sent.blockhash === 'string' &&
            sent.hex,
            '거래의 블록 기록을 확인하지 못했습니다.'
          );

          const confirmed = transactionEvidence(
            await rpc(input.node, 'decoderawtransaction', [sent.hex]),
            funded.changepos,
            'confirmed-transaction'
          );

          assert(
            confirmed.txid === txid && sameOutputs(confirmed.outputs, actual.outputs),
            '확정된 거래의 출력이 서명된 거래와 다릅니다.'
          );

          const block = await rpc(input.node, 'getblock', [sent.blockhash, 1]);

          assert(
            block.hash === sent.blockhash &&
            Array.isArray(block.tx) &&
            block.tx.includes(txid),
            '해당 블록에서 거래 ID를 확인하지 못했습니다.'
          );

          const received = evidence.to
            ? await rpc(evidence.to, 'gettransaction', [txid], true)
            : null;

          assert(
            !received ||
            (received.confirmations >= 1 && received.blockhash === sent.blockhash),
            '수신 지갑에서 같은 블록의 거래를 확인하지 못했습니다.'
          );

          evidence.actualTransaction = confirmed;
          evidence.blockVerified = true;

          const receipt = {
            txid,
            from: input.node,
            to: evidence.to,
            address: confirmed.address,
            amount: confirmed.amount,
            fee: typeof sent.fee === 'number' ? -sent.fee : null,
            block: sent.blockhash,
            confirmations: sent.confirmations,
            recipientWalletVerified: !!received,
            blockVerified: true
          };

          Object.assign(evidence, receipt);
          log('confirmed', receipt);

          return evidence;
        } catch (error) {
          evidence.blockedBeforeSigning = !evidence.signingAttempted;
          evidence.failureStage = stage;

          error.evidence = evidence;

          if (evidence.broadcastAttempted) {
            error.message = `${
              evidence.submitted
                ? '거래는 전송됐지만 결과 확인을 완료하지 못했습니다.'
                : '거래 제출을 시도했지만 수락 여부를 확인하지 못했습니다.'
            } 중복 송금하지 말고 거래내역을 확인하세요. 거래 ID: ${evidence.txid}. ${error.message}`;
          }

          throw error;
        } finally {
          let after = [];

          try {
            after = await snapshot();
          } catch (error) {
            evidence.balanceObservationError = error.message;
          }

          evidence.balances = balanceChanges(balancesBefore, after);

          evidence.balanceUnchanged = evidence.balances.some(
            row => row.delta !== null && row.delta !== 0
          )
            ? false
            : evidence.balances.every(row => row.delta !== null)
              ? true
              : null;

          log('balances-after', evidence.balances);
        }
      },
      {
        clearHistory: input.action === 'reset',
        jobSendMode: psbtActions.includes(input.action) ? 'protected' : requestSendMode,
        psbtLab: psbtActions.includes(input.action) ? true : psbtLab,
        requestTraceId,
        session
      }
    );

    res.setHeader('X-Experiment-ID', job.traceId);
    send(res, 202, job);

  } catch (e) {
    send(res, e.status || 500, {
      error: e.status
        ? e.message
        : '요청 처리 실패. PC의 노드 상태와 서버 로그를 확인하세요.'
    });
  }
};

const server = http.createServer(handler);

let secureServer;

if (tlsEnabled) {
  secureServer = https.createServer({
    key: await readFile(path.join(local, 'tls', 'server-key.pem')),
    cert: await readFile(path.join(local, 'tls', 'server-cert.pem')),
    minVersion: 'TLSv1.2'
  }, handler);

  secureServer.listen(
    Number(process.env.LAB_TLS_PORT || 8443),
    '127.0.0.1',
    () => console.log(`Lab 3 HTTPS listener: https://localhost:${secureServer.address().port}`)
  );
}

const port = Number(process.env.LAB_PORT || 8000);

server.listen(port, host, () => {
  console.log(`Regtest Lab: http://${host}:${server.address().port}`);
  console.log(`HTTP send mode: ${sendMode}`);
  console.log('접속 키 파일: .local/access.json');
});