import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';

const certificateErrors = new Set(['DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'CERT_HAS_EXPIRED', 'ERR_TLS_CERT_ALTNAME_INVALID']);
export const isCertificateFailure = error => certificateErrors.has(error?.code);

// Explicit local proxy, not OS/browser proxy settings. HTTPS keeps verification ON.
export function probeRequest({ port, secure, proxyPort, ca, token, payload, traceId, caseId, timeout = 7000 }) {
  return new Promise((resolve, reject) => {
    const bytes = Buffer.from(JSON.stringify(payload));
    let agent, tunnel, request, done = false;
    const finish = (error, result) => {
      if (done) return;
      done = true; clearTimeout(timer); agent?.destroy(); tunnel?.destroy();
      error ? reject(error) : resolve(result);
    };
    const timer = setTimeout(() => {
      request?.destroy(); finish(Object.assign(new Error('Local comparison request timed out'), {code:'ETIMEDOUT'}));
    }, timeout);
    const send = () => {
      const headers = {'Content-Type':'application/json', 'Content-Length':bytes.length, Authorization:'Bearer '+token};
      if (traceId) headers['X-Experiment-ID'] = traceId;
      if (caseId) headers['X-Transport-Case'] = caseId;
      const options = {hostname:'127.0.0.1', port, method:'POST', path:'/api/transport-probe', headers};
      if (secure) Object.assign(options, {ca, rejectUnauthorized:true, servername:'localhost', ...(agent ? {agent} : {})});
      else if (proxyPort) Object.assign(options, {port:proxyPort, path:`http://127.0.0.1:${port}/api/transport-probe`});
      request = (secure ? https : http).request(options, response => {
        const protocol = response.socket.getProtocol?.() || null;
        const chunks=[]; let count=0;
        response.on('data', chunk => { count+=chunk.length; if (count>65536) { request.destroy(); finish(new Error('Oversized probe response')); } else chunks.push(chunk); });
        response.on('error', finish);
        response.on('end', () => {
          try { finish(null, {status:response.statusCode, tlsProtocol:protocol, body:JSON.parse(Buffer.concat(chunks).toString('utf8'))}); }
          catch { finish(new Error('The probe did not return JSON. Check server/proxy modes.')); }
        });
      });
      request.on('error', finish); request.end(bytes);
    };
    if (secure && proxyPort) {
      const connect = http.request({hostname:'127.0.0.1',port:proxyPort,method:'CONNECT',path:`127.0.0.1:${port}`,headers:{Host:`127.0.0.1:${port}`}});
      connect.on('error', finish);
      connect.on('connect', (response, socket, head) => {
        tunnel = socket;
        if (response.statusCode !== 200) return finish(new Error(`Proxy CONNECT failed: ${response.statusCode}`));
        if (head.length) socket.unshift(head);
        agent = new https.Agent({keepAlive:false});
        agent.createConnection = () => tls.connect({socket, servername:'localhost', ca, rejectUnauthorized:true, ALPNProtocols:['http/1.1']});
        send();
      });
      request = connect; connect.end();
    } else send();
  });
}

export async function compareTransport({ httpPort, httpsPort, proxyPort, ca, token, recipient, attacker, traceId, request = probeRequest }) {
  const payload = {action:'send',node:'A',to:recipient,amount:1,confirm:'REGTEST'};
  const cases = [
    {id:'http-direct', label:'HTTP 정상 대조', secure:false, proxy:false},
    {id:'http-proxy', label:'HTTP 가로채기', secure:false, proxy:true},
    {id:'https-direct', label:'HTTPS 정상 대조', secure:true, proxy:false},
    {id:'https-proxy', label:'HTTPS 신뢰하지 않는 가로채기 인증서', secure:true, proxy:true}
  ];
  const results=[];
  for (const item of cases) {
    try {
      const reply = await request({port:item.secure ? httpsPort : httpPort,secure:item.secure,
        proxyPort:item.proxy ? proxyPort : undefined,ca,token,payload,traceId,caseId:item.id});
      const received=reply.body?.received;
      const reached=reply.status===200 && reply.body?.probeOnly===true;
      const traceMatched=traceId ? reply.body?.traceId===traceId : null;
      const matched=reached && received?.to===(item.proxy && !item.secure ? attacker : recipient) && received.amount===1 && traceMatched!==false;
      results.push({...item, outcome:item.secure && item.proxy ? 'unexpected-acceptance' : matched ? 'verified' : 'inconclusive',
        intendedRecipient:recipient,receivedRecipient:received?.to ?? null,amount:received?.amount ?? null,
        traceId:traceId ?? null,responseTraceId:reply.body?.traceId ?? null,traceMatched,
        status:reply.status,tlsProtocol:reply.tlsProtocol,serverReached:reached,
        altered:reached ? received.to!==recipient : null,certificateBlocked:false});
    } catch (error) {
      const certificateBlocked=item.secure && item.proxy && isCertificateFailure(error);
      results.push({...item,outcome:certificateBlocked ? 'verified' : 'inconclusive',traceId:traceId ?? null,intendedRecipient:recipient,
        receivedRecipient:null,serverReached:null,certificateBlocked,errorCode:error.code || 'REQUEST_ERROR',error:error.message});
    }
  }
  const baseline=results.find(r=>r.id==='https-direct');
  const intercepted=results.find(r=>r.id==='https-proxy');
  // A broken legitimate HTTPS server is not evidence of a blocked attacker.
  if (baseline.outcome!=='verified' && intercepted.certificateBlocked) intercepted.outcome='inconclusive';
  return {type:'transport-compare',traceId:traceId ?? null,client:'Node.js TLS client',createdAt:new Date().toISOString(),
    outcome:results.every(r=>r.outcome==='verified') ? 'verified' : 'inconclusive',
    results,probeOnly:true,broadcast:false,meaning:'통신 계층 비교용 요청입니다. 거래 생성, 서명과 송금은 실행하지 않습니다.'};
}
