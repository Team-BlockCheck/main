import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { compareTransport, probeRequest } from './transport-lab.mjs';

const B = 'bcrt1q-original';
const C = 'bcrt1q-attacker';

test('only certificate failures with a valid HTTPS control count as blocking', async () => {
  const request = async options => {
    if (options.secure && options.proxyPort)
      throw Object.assign(new Error('untrusted'), { code: 'SELF_SIGNED_CERT_IN_CHAIN' });

    return {
      status: 200,
      body: { probeOnly: true, received: { to: options.proxyPort ? C : B, amount: 1 } }
    };
  };

  const options = {
    httpPort: 8000,
    httpsPort: 8443,
    proxyPort: 18080,
    recipient: B,
    attacker: C,
    request
  };

  assert.equal((await compareTransport(options)).outcome, 'verified');

  const disconnected = async options => {
    if (options.secure && options.proxyPort)
      throw Object.assign(new Error('down'), { code: 'ECONNREFUSED' });

    return request(options);
  };

  const report = await compareTransport({ ...options, request: disconnected });
  assert.equal(report.outcome, 'inconclusive');
  assert.equal(report.results.at(-1).certificateBlocked, false);

  const brokenControl = async options => {
    if (options.secure)
      throw Object.assign(new Error('untrusted'), { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' });

    return request(options);
  };

  assert.equal(
    (await compareTransport({ ...options, request: brokenControl })).results.at(-1).outcome,
    'inconclusive'
  );
});

test('acceptance through an intercepted HTTPS connection is never labeled blocked', async () => {
  const report = await compareTransport({
    httpPort: 8000,
    httpsPort: 8443,
    proxyPort: 18080,
    recipient: B,
    attacker: C,
    request: async o => ({
      status: 200,
      body: { probeOnly: true, received: { to: o.proxyPort ? C : B, amount: 1 } }
    })
  });

  assert.equal(report.outcome, 'inconclusive');
  assert.equal(report.results.at(-1).outcome, 'unexpected-acceptance');
});

test('all comparison cases carry the execution ID and mismatched replies are inconclusive', async () => {
  const seen = [];
  const traceId = 'EXP-000123';

  const request = async options => {
    seen.push(options);

    if (options.secure && options.proxyPort)
      throw Object.assign(new Error('untrusted'), { code: 'SELF_SIGNED_CERT_IN_CHAIN' });

    return {
      status: 200,
      body: {
        traceId,
        probeOnly: true,
        received: { to: options.proxyPort ? C : B, amount: 1 }
      }
    };
  };

  const options = {
    httpPort: 8000,
    httpsPort: 8443,
    proxyPort: 18080,
    recipient: B,
    attacker: C,
    traceId,
    request
  };

  const report = await compareTransport(options);

  assert.equal(report.traceId, traceId);
  assert.equal(report.outcome, 'verified');
  assert.deepEqual(seen.map(o => o.caseId), [
    'http-direct',
    'http-proxy',
    'https-direct',
    'https-proxy'
  ]);
  assert.ok(seen.every(o => o.traceId === traceId));

  const mismatch = await compareTransport({
    ...options,
    request: async o => {
      const reply = await request(o);
      return { ...reply, body: { ...reply.body, traceId: 'EXP-000124' } };
    }
  });

  assert.equal(mismatch.outcome, 'inconclusive');
  assert.equal(mismatch.results[0].traceMatched, false);
});

test('real TLS client accepts its local server and rejects a substitute certificate before POST', async t => {
  const candidates = [
    process.env.LAB_OPENSSL,
    'openssl',
    path.join(process.env.ProgramFiles || 'C:/Program Files', 'Git/usr/bin/openssl.exe')
  ].filter(Boolean);

  const openssl = candidates.find(binary => {
    try {
      execFileSync(binary, ['version'], { stdio: 'ignore' });
      return true;
    } catch {
      return false;
    }
  });

  if (!openssl) {
    t.skip('OpenSSL not available for ephemeral TLS fixture');
    return;
  }

  const directory = await mkdtemp(path.join(tmpdir(), 'lab3-tls-test-'));
  const servers = [];
  const sockets = new Set();

  const listen = async server => {
    servers.push(server);
    server.on('connection', s => {
      sockets.add(s);
      s.on('close', () => sockets.delete(s));
    });

    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    return server.address().port;
  };

  try {
    const material = async name => {
      const key = path.join(directory, name + '.key');
      const cert = path.join(directory, name + '.pem');
      const config = path.join(directory, name + '.cnf');

      await writeFile(config, `[req]
distinguished_name = dn
prompt = no
x509_extensions = v3_req

[dn]
CN = localhost

[v3_req]
subjectAltName = @alt_names

[alt_names]
DNS.1 = localhost
IP.1 = 127.0.0.1
`);

      execFileSync(openssl, [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-days',
        '1',
        '-subj',
        '/CN=localhost',
        '-config',
        config,
        '-extensions',
        'v3_req',
        '-keyout',
        key,
        '-out',
        cert
      ], { stdio: 'ignore' });

      return {
        key: await readFile(key),
        cert: await readFile(cert)
      };
    };

    const trusted = await material('trusted');
    const substitute = await material('substitute');

    let roguePosts = 0;

    const echo = async (req, res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);

      const payload = JSON.parse(Buffer.concat(chunks).toString());

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        probeOnly: true,
        received: payload,
        traceId: req.headers['x-experiment-id']
      }));
    };

    const httpPort = await listen(http.createServer(echo));
    const httpsPort = await listen(https.createServer(trusted, echo));

    const roguePort = await listen(
      https.createServer(substitute, (req, res) => {
        roguePosts++;
        echo(req, res);
      })
    );

    const proxy = http.createServer(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);

      const payload = JSON.parse(Buffer.concat(chunks).toString());
      payload.to = C;

      const upstream = http.request({
        hostname: '127.0.0.1',
        port: httpPort,
        path: '/api/transport-probe',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Experiment-ID': req.headers['x-experiment-id']
        }
      }, r => {
        res.writeHead(r.statusCode, r.headers);
        r.pipe(res);
      });

      upstream.end(JSON.stringify(payload));
    });

    proxy.on('connect', (req, socket) => {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');

      const upstream = net.connect(roguePort, '127.0.0.1', () => {
        socket.pipe(upstream);
        upstream.pipe(socket);
      });

      sockets.add(upstream);
      upstream.on('close', () => sockets.delete(upstream));

      socket.on('error', () => upstream.destroy());
      socket.on('close', () => upstream.destroy());
      upstream.on('error', () => socket.destroy());
    });

    const proxyPort = await listen(proxy);

    const result = await compareTransport({
      httpPort,
      httpsPort,
      proxyPort,
      ca: trusted.cert,
      token: 'test-only',
      recipient: B,
      attacker: C,
      traceId: 'EXP-000123'
    });

    assert.equal(result.outcome, 'verified');
    assert.equal(result.results[1].receivedRecipient, C);
    assert.equal(result.results[2].tlsProtocol.startsWith('TLS'), true);
    assert.equal(result.results[2].responseTraceId, 'EXP-000123');
    assert.equal(result.results[3].certificateBlocked, true);
    assert.equal(roguePosts, 0);

    await assert.rejects(probeRequest({
      port: httpsPort,
      secure: true,
      ca: substitute.cert,
      token: 'test',
      payload: { to: B, amount: 1 }
    }));
  } finally {
    for (const socket of sockets) socket.destroy();

    await Promise.all(
      servers.map(server => new Promise(resolve => server.close(resolve)))
    );

    await rm(directory, { recursive: true, force: true });
  }
});