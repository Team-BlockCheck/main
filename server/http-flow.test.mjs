// API control-flow checks with a fake Core adapter, NOT real blockchain validation.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,mkdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';

const decodedMetadata = {
  unknown: {'fc0100':'00ff'},
  inputs: [{witness_utxo:{amount:2,scriptPubKey:{address:'bcrt1qA',hex:'0014aaaa'}},unknown:{'fc0200':'abcd'}}],
  future_metadata: {nested:['complete-rpc-result',false,null,{value:123}]}
};
function expectedDecoded(version, recipient='bcrt1qB') {
  const decoded = version === 2
    ? {psbt_version:2,output_count:2,outputs:[{amount:1,script:{address:recipient,hex:'0014abcd'}},{amount:0.5,script:{address:'bcrt1qchange',hex:'0014defa'},bip32_derivs:[]}]}
    : version === 99 ? {psbt_version:2,output_count:1,outputs:[{amount:1,script:'0014abcd'}]}
    : {tx:{vout:[{value:1,scriptPubKey:{address:recipient}}]}};
  return {...decoded,...decodedMetadata};
}

async function fixture(mode, version=0, postsignCase='normal', evidenceCase={}) {
  const root = await mkdtemp(path.join(tmpdir(),'blockcheck-http-'));
  for (const name of ['index.mjs','intent.mjs','send-policy.mjs','transfer-evidence.mjs','experiment-trace.mjs','transport-lab.mjs']) {
    await writeFile(path.join(root,name),await readFile(new URL(name,import.meta.url)));
  }
  await writeFile(path.join(root,'bitcoin.mjs'), `
import {writeFile} from 'node:fs/promises';
export const root = ${JSON.stringify(root)};
export const dataRoot = root;
export const nodes = ['A','B','C'];
export const guard = async()=>{};
export const connect = async()=>{};
export const sync = async()=>{};
export const mine = async(node,count)=>{
 await record('mine');
 if(!mined){
  balances[sender]=Number((balances[sender]-actualAmount()-0.00001).toFixed(8));
  const payee=nodes.find(id=>actualAddress()==='bcrt1q'+id);
  if(payee)balances[payee]=Number((balances[payee]+actualAmount()).toFixed(8));
 }
 mined=true;await writeFile(root+'/mined.json',JSON.stringify({node,count}));return ['test-block'];
};
export const fundNode = async()=>({});
export const zeroNodeBalance = async()=>({});
export const address = async n=>'bcrt1q'+n;
export const receivingAddress = address;
const evidenceCase = ${JSON.stringify(evidenceCase)};
const actualAddress = () => evidenceCase.actualAddress || recipient;
const actualAmount = () => evidenceCase.actualAmount ?? amount;
const balances=Object.fromEntries(nodes.map(id=>[id,10]));
export const snapshot = async()=>nodes.map(id=>({id,online:true,balance:balances[id]}));
let recipient, amount=1, sender='A', mined=false; const calls=[]; let writes=Promise.resolve();
async function record(method){
 calls.push(method); const content=JSON.stringify(calls);
 writes=writes.then(()=>writeFile(root+'/calls.json',content)); await writes;
}
export async function rpc(n,method,params) {
 await record(method);
 if(method==='validateaddress')return {isvalid:true,iswitness:true};
 if(method==='getaddressinfo')return {ismine:true,ischange:true,iswatchonly:false};
 if(method==='walletcreatefundedpsbt'){sender=n;recipient=Object.keys(params[1][0])[0];amount=params[1][0][recipient];return {psbt:'unsigned',changepos:${version === 2 ? 1 : -1},fee:0.00001};}
 if(method==='decodepsbt'){
  const payee=evidenceCase.psbtAddress || recipient;
  return {...${version == 2 ? "{psbt_version:2,output_count:2,outputs:[{amount:1,script:{address:payee,hex:'0014abcd'}},{amount:0.5,script:{address:'bcrt1qchange',hex:'0014defa'},bip32_derivs:[]}]}" : version == 99 ? "{psbt_version:2,output_count:1,outputs:[{amount:1,script:'0014abcd'}]}" : "{tx:{vout:[{value:1,scriptPubKey:{address:payee}}]}}"},...${JSON.stringify(decodedMetadata)}};
 }
 if(method==='walletprocesspsbt'){
  if(evidenceCase.signingDelayMs)await new Promise(resolve=>setTimeout(resolve,evidenceCase.signingDelayMs));
  return {complete:!evidenceCase.signingIncomplete,psbt:'signed'};
 }
 if(method==='finalizepsbt')return {complete:true,hex:'0011'};
 if(method==='decoderawtransaction')return {txid:'test-txid',vin:[],vout:[{n:0,value:actualAmount(),scriptPubKey:{address:actualAddress()}}${version === 2 ? ",{n:1,value:0.5,scriptPubKey:{address:'bcrt1qchange'}}" : ''}]};
 if(method==='sendrawtransaction'){mined=false;if(evidenceCase.submissionError)throw new Error('RPC response lost');return 'test-txid';}
 if(method==='getrawmempool')return mined?[]:['test-txid'];
 if(method==='gettransaction')return {txid:'test-txid',hex:'0011',blockhash:'test-block',confirmations:1,fee:-0.00001};
 if(method==='getblock')return {hash:'test-block',height:1,tx:evidenceCase.blockMissing?[]:['test-txid']};
 throw new Error('Unexpected fixture call '+method);
}
`);
  await writeFile(path.join(root,'experiments.mjs'), "export const scenarios=[];export const bootstrap=async()=>({});export const runScenario=async()=>({});");
  // Fake staged experiment: API/session checks only, not signature validation.
  await writeFile(path.join(root,'postsign.mjs'), `
import {writeFile} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
const calls=[]; const mode=${JSON.stringify(postsignCase)};
async function record(step){calls.push(step);await writeFile(${JSON.stringify(root)}+'/postsign-calls.json',JSON.stringify(calls));}
export const publicPostsign=draft=>draft;
export async function preparePostsign({amount}){
 await record('prepare');
 if(mode==='prepare-error')throw new Error('원본 거래 준비 실패');
 return {id:randomBytes(16).toString('hex'),createdAt:new Date(Date.now()-(mode==='expired'?16*60*1000:0)).toISOString(),stage:'prepared',from:'A',to:'B',replacement:'C',amount,original:{hex:'0011',txid:'normal-txid',address:'bcrt1qB'},mutated:null,broadcast:false};
}
export async function mutatePostsign(draft){await record('mutate');return {...draft,stage:'mutated',mutated:{hex:'0022',txid:'changed-txid',address:'bcrt1qC'},signaturesPreserved:true};}
export async function verifyPostsign(draft){
 await record('verify');
 const results=mode==='inconclusive'?{original:{allowed:false,'reject-reason':'missing-inputs'},mutated:{allowed:false,'reject-reason':'missing-inputs'}}:{original:{allowed:true},mutated:{allowed:false,'reject-reason':'mandatory-script-verify-flag-failed'}};
 return {...draft,stage:'verified',results,outcome:mode==='inconclusive'?'inconclusive':'signature-rejected'};
}
`);
  let child, port;
  const start=async()=>{
    let output='',errors='';port=undefined;
    child=spawn(process.execPath,[path.join(root,'index.mjs')],{
      env:{...process.env,LAB_TEST_DATA:'',LAB_TLS:'',LAB_SEND_MODE:mode,LAB_HOST:'127.0.0.1',LAB_PORT:'0',LAB_ORIGINS:'http://127.0.0.1:18080'},stdio:['ignore','pipe','pipe']
    });
    child.stdout.on('data',d=>output+=d);child.stderr.on('data',d=>errors+=d);
    for(let i=0;i<200;i++){
      const found=output.match(/Regtest Lab: http:\/\/127\.0\.0\.1:(\d+)/);
      if(found){port=Number(found[1]);break;}
      if(child.exitCode!==null)throw new Error(errors);
      await new Promise(r=>setTimeout(r,10));
    }
    if(!port)throw new Error('Fixture did not start: '+errors);
  };
  await start();
  const keys=JSON.parse(await readFile(path.join(root,'.local/access.json'),'utf8'));
  const request=async(payload,role='admin',origin,sessionToken,endpoint=payload?'actions':'state',extraHeaders={})=>{
    const headers={Authorization:'Bearer '+keys[role]};
    if(origin)headers.Origin=origin;
    if(sessionToken!==undefined)headers['X-Lab-Session']=sessionToken;
    if(payload)headers['Content-Type']='application/json';
    return fetch('http://127.0.0.1:'+port+'/api/'+endpoint,{
      method:payload?'POST':'GET',headers:{...headers,...extraHeaders},...(payload?{body:JSON.stringify({confirm:'REGTEST',...payload})}:{})
    });
  };
  const session=async(psbtLab,role='admin')=>{
    const response=await request({psbtLab},role,undefined,undefined,'session');
    assert.equal(response.status,200);
    const result=await response.json();assert.equal(result.psbtLab,psbtLab);
    assert.match(result.sessionToken,/^[a-f0-9]{64}$/);return result.sessionToken;
  };
  const preflight=async()=>fetch('http://127.0.0.1:'+port+'/api/session',{
    method:'OPTIONS',headers:{Origin:'http://127.0.0.1:18080','Access-Control-Request-Headers':'Authorization, Content-Type, X-Lab-Session, X-Experiment-ID'}
  });
  const trace=async(sessionToken,role='admin')=>{
    const response=await request({},role,undefined,sessionToken,'trace');
    assert.equal(response.status,200);
    const {traceId}=await response.json();
    assert.match(traceId,/^EXP-\d{6,}$/);
    assert.equal(response.headers.get('X-Experiment-ID'),traceId);
    return traceId;
  };
  const intent=async()=>{
    const id='a'.repeat(32);await mkdir(path.join(root,'.local/trusted-intents'),{recursive:true});
    await writeFile(path.join(root,'.local/trusted-intents',id+'.json'),JSON.stringify({node:'A',address:'bcrt1qB',amount:1,createdAt:Date.now()}));return id;
  };
  const finish=async response=>{
    assert.equal(response.status,202);
    const {id,traceId}=await response.json();
    assert.match(traceId,/^EXP-\d{6,}$/);
    assert.equal(response.headers.get('X-Experiment-ID'),traceId);
    for(let i=0;i<200;i++){
      const state=await(await request()).json();const record=state.history.find(r=>r.id===id);
      if(record && state.busy?.id!==id){
        assert.equal(record.traceId,traceId);
        assert(record.events.every(event=>event.traceId===traceId));
        if(record.evidence)assert.equal(record.evidence.traceId,traceId);
        return record;
      }
      await new Promise(r=>setTimeout(r,10));
    }throw new Error('Job timeout');
  };
  const stop=async()=>{child.kill();await new Promise(r=>child.exitCode!==null?r():child.once('exit',r));};
  const restart=async()=>{await stop();await start();};
  const close=async()=>{await stop();await rm(root,{recursive:true,force:true});};
  return {root,request,session,preflight,trace,intent,finish,restart,close};
}

test('authenticated reservations create increasing trace IDs and expose them to the browser',async()=>{
 const f=await fixture('protected');try{
  assert.equal((await f.request({},'unknown',undefined,undefined,'trace')).status,401);
  const token=await f.session(false);
  const first=await f.trace(token);const second=await f.trace(token);
  assert.equal(Number(second.slice(4)),Number(first.slice(4))+1);
  const preflight=await f.preflight();
  assert.match(preflight.headers.get('access-control-allow-headers'),/X-Experiment-ID/i);
  const response=await f.request({action:'bootstrap'},'admin','http://127.0.0.1:18080',token,'actions',{'X-Experiment-ID':first});
  assert.match(response.headers.get('access-control-expose-headers'),/X-Experiment-ID/i);
  const record=await f.finish(response);
  assert.equal(record.traceId,first);
 }finally{await f.close();}
});

test('a reserved trace ID is single-use and stays bound to its role and session',async()=>{
 const f=await fixture('protected');try{
  const first=await f.session(false,'A');const other=await f.session(false,'A');const wrongRole=await f.session(false,'B');
  const traceId=await f.trace(first,'A');
  const header={'X-Experiment-ID':traceId};
  const payload={action:'send',node:'A',to:'bcrt1qB',amount:1};
  assert.equal((await f.request(payload,'A',undefined,other,'actions',header)).status,409);
  assert.equal((await f.request({action:'send',node:'B',to:'bcrt1qA',amount:1},'B',undefined,wrongRole,'actions',header)).status,409);
  const record=await f.finish(await f.request(payload,'A',undefined,first,'actions',header));
  assert.equal(record.traceId,traceId);assert.equal(record.status,'passed');
  assert.equal((await f.request(payload,'A',undefined,first,'actions',header)).status,409);
 }finally{await f.close();}
});

test('malformed and unreserved trace headers cannot start a signing job',async()=>{
 const f=await fixture('protected');try{
  const token=await f.session(false,'A');
  const payload={action:'send',node:'A',to:'bcrt1qB',amount:1};
  for(const traceId of ['', 'EXP-not-a-number', '1', 'x'.repeat(100)]){
   assert.equal((await f.request(payload,'A',undefined,token,'actions',{'X-Experiment-ID':traceId})).status,400);
  }
  assert.equal((await f.request(payload,'A',undefined,token,'actions',{'X-Experiment-ID':'EXP-999999'})).status,409);
  const state=await(await f.request()).json();assert.equal(state.busy,null);assert.deepEqual(state.history,[]);
  await assert.rejects(readFile(path.join(f.root,'calls.json')),{code:'ENOENT'});
 }finally{await f.close();}
});

test('legacy clients receive automatic trace IDs without accepting a caller-supplied body alias',async()=>{
 const f=await fixture('protected');try{
  const token=await f.session(false,'A');
  const record=await f.finish(await f.request({action:'send',node:'A',to:'bcrt1qB',amount:1,traceId:'EXP-999999'},'A',undefined,token));
  assert.equal(record.status,'passed');assert.match(record.traceId,/^EXP-\d{6,}$/);
  assert.notEqual(record.traceId,'EXP-999999');
  const original=record.id;
  assert.match(original,/^[a-f0-9]{16}$/);
  assert.notEqual(original,record.traceId);
 }finally{await f.close();}
});

test('a failed protected send preserves the same trace ID across response, events and evidence',async()=>{
 const f=await fixture('protected');try{
  const token=await f.session(true,'A');const intentId=await f.intent();const traceId=await f.trace(token,'A');
  const response=await f.request({action:'send',node:'A',to:'bcrt1qC',amount:1,intentId,traceId:'EXP-999999',sendMode:'vulnerable'},'A',undefined,token,'actions',{'X-Experiment-ID':traceId});
  const record=await f.finish(response);
  assert.equal(record.status,'failed');assert.equal(record.traceId,traceId);assert.equal(record.sendMode,'protected');
  assert.equal(record.evidence.traceId,traceId);assert.equal(record.evidence.signed,false);
  assert(record.events.some(event=>event.step==='intent-check'&&event.traceId===traceId&&event.data.matched===false));
  await assert.rejects(readFile(path.join(f.root,'calls.json')),{code:'ENOENT'});
 }finally{await f.close();}
});

test('post-sign lab requires an ordinary admin session and cannot be enabled by body flags',async()=>{
 const f=await fixture('protected');try{
  const ordinary=await f.session(false);const protectedSession=await f.session(true);const nodeSession=await f.session(false,'A');
  for(const [role,token] of [['admin',undefined],['admin',protectedSession],['A',nodeSession]]){
   assert.equal((await f.request({action:'postsign-prepare',amount:1,psbtLab:false},role,undefined,token)).status,403);
  }
  for(const amount of [undefined,'1',0,11])assert.equal((await f.request({action:'postsign-prepare',amount},'admin',undefined,ordinary)).status,400);
  await assert.rejects(readFile(path.join(f.root,'postsign-calls.json')),{code:'ENOENT'});
 }finally{await f.close();}
});

test('post-sign stages stay session-scoped, sequential and independent of transfers',async()=>{
 const f=await fixture('protected');try{
  const token=await f.session(false);const other=await f.session(false);
  const request=payload=>f.request(payload,'admin',undefined,token);
  const state=async session=>(await f.request(null,'admin',undefined,session)).json();
  assert.equal((await request({action:'postsign-verify',experimentId:'none'})).status,409);
  const prepared=await f.finish(await request({action:'postsign-prepare',amount:1}));
  assert.equal(prepared.status,'passed');assert.equal(prepared.evidence.stage,'prepared');
  const id=prepared.evidence.id;
  assert.equal((await state(token)).postsign.id,id);
  assert.equal((await state(other)).postsign,null);
  assert.equal((await f.request({action:'postsign-mutate',experimentId:id},'admin',undefined,other)).status,409);
  assert.equal((await request({action:'postsign-mutate',experimentId:'wrong'})).status,409);
  assert.equal((await request({action:'postsign-verify',experimentId:id})).status,409);
  const mutated=await f.finish(await request({action:'postsign-mutate',experimentId:id}));
  assert.equal(mutated.status,'passed');assert.equal(mutated.evidence.stage,'mutated');
  assert.equal((await request({action:'postsign-mutate',experimentId:id})).status,409);
  const verified=await f.finish(await request({action:'postsign-verify',experimentId:id}));
  assert.equal(verified.status,'passed');assert.equal(verified.evidence.outcome,'signature-rejected');
  assert.equal(verified.evidence.broadcast,false);
  assert.equal((await state(token)).postsign.stage,'verified');
  assert.equal((await request({action:'postsign-verify',experimentId:id})).status,409);
  assert.deepEqual(JSON.parse(await readFile(path.join(f.root,'postsign-calls.json'),'utf8')),['prepare','mutate','verify']);
  await assert.rejects(readFile(path.join(f.root,'mined.json')),{code:'ENOENT'});
  await assert.rejects(readFile(path.join(f.root,'calls.json')),{code:'ENOENT'});
 }finally{await f.close();}
});

test('expired post-sign draft requires preparing a new original transaction',async()=>{
 const f=await fixture('protected',0,'expired');try{
  const token=await f.session(false);
  const prepared=await f.finish(await f.request({action:'postsign-prepare',amount:1},'admin',undefined,token));
  assert.equal(prepared.evidence.expired,true);
  assert.equal((await f.request({action:'postsign-mutate',experimentId:prepared.evidence.id},'admin',undefined,token)).status,409);
  assert.deepEqual(JSON.parse(await readFile(path.join(f.root,'postsign-calls.json'),'utf8')),['prepare']);
 }finally{await f.close();}
});

test('non-signature post-sign failures keep full evidence and are not successful experiments',async()=>{
 const f=await fixture('protected',0,'inconclusive');try{
  const token=await f.session(false);const request=payload=>f.request(payload,'admin',undefined,token);
  const prepared=await f.finish(await request({action:'postsign-prepare',amount:1}));
  const experimentId=prepared.evidence.id;
  await f.finish(await request({action:'postsign-mutate',experimentId}));
  const verified=await f.finish(await request({action:'postsign-verify',experimentId}));
  assert.equal(verified.status,'failed');
  assert.equal(verified.events.find(e=>e.step==='postsign-result').data.outcome,'inconclusive');
  const state=await(await f.request(null,'admin',undefined,token)).json();
  assert.equal(state.postsign.stage,'verified');assert.equal(state.postsign.results.original['reject-reason'],'missing-inputs');
 }finally{await f.close();}
});

test('authenticated login stores independent checkbox selections and permits the session header',async()=>{
 const f=await fixture('vulnerable');try{
  assert.equal((await f.request({psbtLab:false},'unknown',undefined,undefined,'session')).status,401);
  for(const psbtLab of [undefined,'false',0,null]){
   assert.equal((await f.request({psbtLab},'A',undefined,undefined,'session')).status,400);
  }
  const ordinary=await f.session(false,'A');const lab=await f.session(true,'A');
  assert.notEqual(ordinary,lab);
  const ordinaryState=await(await f.request(null,'A',undefined,ordinary)).json();
  const labState=await(await f.request(null,'A',undefined,lab)).json();
  assert.equal(ordinaryState.psbtLab,false);assert.equal(ordinaryState.sendMode,'standard');
  assert.equal(labState.psbtLab,true);assert.equal(labState.sendMode,'protected');
  const legacyState=await(await f.request(null,'A')).json();
  assert.equal(legacyState.psbtLab,true);assert.equal(legacyState.sendMode,'vulnerable');
  const preflight=await f.preflight();assert.equal(preflight.status,204);
  assert.match(preflight.headers.get('access-control-allow-headers'),/X-Lab-Session/i);
  await assert.rejects(readFile(path.join(f.root,'calls.json')),{code:'ENOENT'});
 }finally{await f.close();}
});

test('ordinary session sends without an intent ID, confirms, and leaves trusted intents untouched',async()=>{
 const f=await fixture('protected');try{
  const id=await f.intent();const token=await f.session(false,'A');
  const record=await f.finish(await f.request({action:'send',node:'A',to:'bcrt1qC',amount:1,psbtLab:true,sendMode:'protected'},'A',undefined,token));
  assert.equal(record.status,'passed');assert.equal(record.sendMode,'standard');assert.equal(record.psbtLab,false);
  assert.equal(record.evidence.address,'bcrt1qC');assert.equal(record.evidence.mode,'standard');
  assert.equal(record.evidence.psbtLab,false);assert.equal(record.evidence.intendedAddress,null);
  assert.equal(record.evidence.intentMatched,null);assert.equal(record.evidence.psbtMatched,null);
  assert.equal(record.evidence.signed,true);assert.equal(record.evidence.submitted,true);
  assert.equal(record.evidence.signingAttempted,true);assert.equal(record.evidence.broadcastAttempted,true);
  assert.equal(record.evidence.blockedBeforeSigning,false);assert.equal(record.evidence.blockVerified,true);
  assert.equal(record.evidence.actualTransaction.source,'confirmed-transaction');
  assert.equal(record.evidence.actualTransaction.txid,'test-txid');
  assert.equal(record.evidence.actualTransaction.address,'bcrt1qC');
  assert.equal(record.evidence.actualTransaction.amount,1);
  assert(record.evidence.actualTransaction.outputs.some(output=>output.address==='bcrt1qC'&&output.amount===1));
  assert.equal(record.evidence.mempoolObservation.complete,true);
  assert.equal(record.evidence.mempoolObservation.timedOut,false);
  for(const node of ['A','C']){
   assert(record.evidence.mempoolObservation.requiredNodes.includes(node));
   const observed=record.evidence.mempoolObservation.nodes.find(item=>item.node===node);
   assert.equal(observed.seen,true);assert.equal(typeof observed.firstSeenAt,'string');
  }
  assert.equal(record.evidence.balanceUnchanged,false);
  assert.deepEqual(record.evidence.balances.map(({node,before,after,delta})=>({node,before,after,delta})),[
   {node:'A',before:10,after:8.99999,delta:-1.00001},
   {node:'B',before:10,after:10,delta:0},
   {node:'C',before:10,after:11,delta:1},
  ]);
  assert.equal(record.events.find(e=>e.step==='transfer-plan').data.intended,null);
  assert.equal(record.events.some(e=>['intent-check','psbt-check','psbt-verified'].includes(e.step)),false);
  assert.equal(record.events.find(e=>e.step==='confirmed').data.confirmations,1);
  const calls=JSON.parse(await readFile(path.join(f.root,'calls.json'),'utf8'));
  for(const method of ['walletcreatefundedpsbt','decodepsbt','walletprocesspsbt','finalizepsbt','decoderawtransaction','sendrawtransaction','getrawmempool','gettransaction','getblock'])assert(calls.includes(method));
  assert(calls.indexOf('getrawmempool')<calls.indexOf('mine'));
  assert(calls.indexOf('mine')<calls.indexOf('getblock'));
  assert.deepEqual(JSON.parse(await readFile(path.join(f.root,'mined.json'),'utf8')),{node:'A',count:1});
  const original=JSON.parse(await readFile(path.join(f.root,'.local/trusted-intents',id+'.json'),'utf8'));
  assert.equal(original.address,'bcrt1qB');
 }finally{await f.close();}
});

test('finalized transaction evidence comes from decoded outputs and a request mismatch stops before broadcast',async()=>{
 const f=await fixture('protected',0,'normal',{actualAddress:'bcrt1qC',actualAmount:0.75});try{
  const token=await f.session(false,'A');
  const record=await f.finish(await f.request({action:'send',node:'A',to:'bcrt1qB',amount:1},'A',undefined,token));
  assert.equal(record.status,'failed');
  assert.equal(record.evidence.requestAddress,'bcrt1qB');
  assert.equal(record.evidence.actualTransaction.source,'finalized-transaction');
  assert.equal(record.evidence.actualTransaction.address,'bcrt1qC');
  assert.equal(record.evidence.actualTransaction.amount,0.75);
  assert.equal(record.evidence.signed,true);assert.equal(record.evidence.submitted,false);
  assert.equal(record.evidence.blockedBeforeSigning,false);
  assert.equal(record.evidence.failureStage,'signed-transaction');
  assert.equal(record.evidence.blockVerified,false);
  assert.equal(record.evidence.balanceUnchanged,true);
  assert.equal(record.evidence.mempoolObservation,null);
  const calls=JSON.parse(await readFile(path.join(f.root,'calls.json'),'utf8'));
  assert(calls.includes('decoderawtransaction'));
  for(const method of ['sendrawtransaction','getrawmempool','getblock','mine'])assert.equal(calls.includes(method),false);
  assert(record.events.some(event=>event.step==='balances-before'));
  assert(record.events.some(event=>event.step==='balances-after'));
  await assert.rejects(readFile(path.join(f.root,'mined.json')),{code:'ENOENT'});
 }finally{await f.close();}
});

test('a mined block without the transaction cannot produce a verified confirmation',async()=>{
 const f=await fixture('protected',0,'normal',{blockMissing:true});try{
  const token=await f.session(false,'A');
  const record=await f.finish(await f.request({action:'send',node:'A',to:'bcrt1qB',amount:1},'A',undefined,token));
  assert.equal(record.status,'failed');
  assert.equal(record.evidence.signed,true);assert.equal(record.evidence.submitted,true);
  assert.equal(record.evidence.blockVerified,false);
  assert.equal(record.evidence.blockedBeforeSigning,false);
  assert.equal(record.evidence.txid,'test-txid');
  assert.equal(record.evidence.actualTransaction.address,'bcrt1qB');
  assert.equal(record.evidence.actualTransaction.amount,1);
  assert.equal(record.events.some(event=>event.step==='confirmed'),false);
  assert(record.events.some(event=>event.step==='balances-after'));
  assert.equal(record.evidence.balances.length,3);
  const calls=JSON.parse(await readFile(path.join(f.root,'calls.json'),'utf8'));
  assert(calls.includes('sendrawtransaction'));assert(calls.includes('getblock'));
 }finally{await f.close();}
});

test('an incomplete signing attempt is not presented as a pre-signing refusal',async()=>{
 const f=await fixture('protected',0,'normal',{signingIncomplete:true});try{
  const token=await f.session(false,'A');
  const record=await f.finish(await f.request({action:'send',node:'A',to:'bcrt1qB',amount:1},'A',undefined,token));
  assert.equal(record.status,'failed');
  assert.equal(record.evidence.signingAttempted,true);
  assert.equal(record.evidence.signed,false);
  assert.equal(record.evidence.blockedBeforeSigning,false);
  assert.equal(record.evidence.broadcastAttempted,false);
  assert.equal(record.evidence.submitted,false);
  assert.equal(record.evidence.actualTransaction,null);
  assert.equal(record.evidence.failureStage,'sign');
  assert.equal(record.evidence.balanceUnchanged,true);
  const calls=JSON.parse(await readFile(path.join(f.root,'calls.json'),'utf8'));
  assert(calls.includes('walletprocesspsbt'));
  for(const method of ['finalizepsbt','decoderawtransaction','sendrawtransaction','mine'])assert.equal(calls.includes(method),false);
  await assert.rejects(readFile(path.join(f.root,'mined.json')),{code:'ENOENT'});
 }finally{await f.close();}
});

test('a lost submission response preserves the transaction ID and warns against resending',async()=>{
 const f=await fixture('protected',0,'normal',{submissionError:true});try{
  const token=await f.session(false,'A');
  const record=await f.finish(await f.request({action:'send',node:'A',to:'bcrt1qB',amount:1},'A',undefined,token));
  assert.equal(record.status,'failed');
  assert.equal(record.evidence.signingAttempted,true);assert.equal(record.evidence.signed,true);
  assert.equal(record.evidence.broadcastAttempted,true);assert.equal(record.evidence.submitted,false);
  assert.equal(record.evidence.blockedBeforeSigning,false);
  assert.equal(record.evidence.failureStage,'broadcast');
  assert.equal(record.evidence.txid,'test-txid');
  assert.equal(record.evidence.actualTransaction.txid,'test-txid');
  assert.equal(record.evidence.actualTransaction.address,'bcrt1qB');
  assert.equal(record.evidence.blockVerified,false);
  assert.match(record.error,/중복\s*송금/);
  const calls=JSON.parse(await readFile(path.join(f.root,'calls.json'),'utf8'));
  assert(calls.includes('sendrawtransaction'));
  for(const method of ['getrawmempool','getblock','mine'])assert.equal(calls.includes(method),false);
  assert.equal(record.events.some(event=>event.step==='transfer'),false);
  assert(record.events.some(event=>event.step==='balances-after'));
  await assert.rejects(readFile(path.join(f.root,'mined.json')),{code:'ENOENT'});
 }finally{await f.close();}
});

test('checked session always requires an ID and blocks tampering even on a comparison server',async()=>{
 const f=await fixture('vulnerable');try{
  const token=await f.session(true,'A');const input={action:'send',node:'A',to:'bcrt1qC',amount:1,psbtLab:false,sendMode:'vulnerable'};
  for(const intentId of [undefined,'','invalid']){
   assert.equal((await f.request({...input,intentId},'A',undefined,token)).status,400);
  }
  await assert.rejects(readFile(path.join(f.root,'calls.json')),{code:'ENOENT'});
  const id=await f.intent();const record=await f.finish(await f.request({...input,intentId:id},'A',undefined,token));
  assert.equal(record.status,'failed');assert.equal(record.sendMode,'protected');assert.equal(record.psbtLab,true);
  assert(record.events.some(e=>e.step==='intent-check'&&e.data.matched===false&&e.data.enforced));
  assert.equal(record.events.some(e=>e.step==='signed'),false);
  await assert.rejects(readFile(path.join(f.root,'calls.json')),{code:'ENOENT'});
 }finally{await f.close();}
});

for(const mode of ['protected','vulnerable'])test(`body flags or an omitted session cannot enable ID-free sends in ${mode} mode`,async()=>{
 const f=await fixture(mode);try{
  await f.session(false,'A');
  assert.equal((await f.request({action:'send',node:'A',to:'bcrt1qB',amount:1,psbtLab:false,sendMode:'standard'},'A')).status,400);
  await assert.rejects(readFile(path.join(f.root,'calls.json')),{code:'ENOENT'});
 }finally{await f.close();}
});

test('invalid, empty, or wrong-role session tokens are rejected without fallback or RPC',async()=>{
 const f=await fixture('protected');try{
  const token=await f.session(false,'A');
  for(const [role,sessionToken] of [['A','invalid'],['A',''],['B',token],['admin',token]]){
   assert.equal((await f.request(null,role,undefined,sessionToken)).status,401);
   assert.equal((await f.request({action:'send',node:role==='A'?'A':'B',to:'bcrt1qC',amount:1},role,undefined,sessionToken)).status,401);
  }
  await assert.rejects(readFile(path.join(f.root,'calls.json')),{code:'ENOENT'});
 }finally{await f.close();}
});

test('two same-role sessions retain different send rules and record their own modes',async()=>{
 const f=await fixture('vulnerable');try{
  const lab=await f.session(true,'A');const ordinary=await f.session(false,'A');
  const input={action:'send',node:'A',to:'bcrt1qB',amount:1};
  assert.equal((await f.request(input,'A',undefined,lab)).status,400);
  const plainRecord=await f.finish(await f.request(input,'A',undefined,ordinary));
  const id=await f.intent();const labRecord=await f.finish(await f.request({...input,intentId:id},'A',undefined,lab));
  assert.equal(plainRecord.status,'passed');assert.equal(plainRecord.sendMode,'standard');assert.equal(plainRecord.psbtLab,false);
  assert.equal(labRecord.status,'passed');assert.equal(labRecord.sendMode,'protected');assert.equal(labRecord.psbtLab,true);
  assert.equal(labRecord.evidence.psbtMatched,true);
  assert.equal(plainRecord.evidence.psbtMatched,null);
  const states=await Promise.all([ordinary,lab].map(async token=>(await f.request(null,'A',undefined,token)).json()));
  assert.deepEqual(states.map(s=>[s.psbtLab,s.sendMode]),[[false,'standard'],[true,'protected']]);
 }finally{await f.close();}
});

for(const version of [0,2,99])test(`ordinary session retains PSBT schema checks for fixture version ${version}`,async()=>{
 const f=await fixture('protected',version);try{
  const token=await f.session(false,'A');
  const record=await f.finish(await f.request({action:'send',node:'A',to:'bcrt1qB',amount:1,intentId:'ignored-invalid-id'},'A',undefined,token));
  assert.equal(record.status,version===99?'failed':'passed');
  const calls=JSON.parse(await readFile(path.join(f.root,'calls.json'),'utf8'));
  assert.equal(calls.includes('walletprocesspsbt'),version!==99);
  assert.equal(calls.includes('sendrawtransaction'),version!==99);
  if(version===2)assert.equal(record.events.find(e=>e.step==='psbt-outputs').data.outputs[1].change,true);
 }finally{await f.close();}
});

test('protected API blocks altered recipient before any PSBT or signing RPC',async()=>{
 const f=await fixture('protected');try{
  const id=await f.intent();
  const record=await f.finish(await f.request({action:'send',node:'A',to:'bcrt1qC',amount:1,intentId:id}));
  assert.equal(record.status,'failed');
  assert(record.events.some(e=>e.step==='intent-check'&&!e.data.matched&&e.data.enforced));
  assert.equal(record.events.some(e=>e.step==='transfer'),false);
  assert.equal(record.evidence.signed,false);assert.equal(record.evidence.submitted,false);
  assert.equal(record.evidence.signingAttempted,false);assert.equal(record.evidence.broadcastAttempted,false);
  assert.equal(record.evidence.blockedBeforeSigning,true);assert.equal(record.evidence.blockVerified,false);
  assert.equal(record.evidence.actualTransaction,null);assert.equal(record.evidence.mempoolObservation,null);
  assert.equal(record.evidence.balanceUnchanged,true);
  assert.deepEqual(record.evidence.balances.map(({node,before,after,delta})=>({node,before,after,delta})),[
   {node:'A',before:10,after:10,delta:0},
   {node:'B',before:10,after:10,delta:0},
   {node:'C',before:10,after:10,delta:0},
  ]);
  assert(record.events.some(event=>event.step==='balances-before'));
  assert(record.events.some(event=>event.step==='balances-after'));
  await assert.rejects(readFile(path.join(f.root,'calls.json')),{code:'ENOENT'});
 }finally{await f.close();}
});
test('vulnerable API signs changed destination; mode cannot be overridden by request',async()=>{
 const f=await fixture('vulnerable');try{
  const id=await f.intent();
  const record=await f.finish(await f.request({action:'send',node:'A',to:'bcrt1qC',amount:1,intentId:id,sendMode:'protected'}));
  assert.equal(record.status,'passed');assert.equal(record.sendMode,'vulnerable');
  assert.equal(record.evidence.address,'bcrt1qC');assert.equal(record.evidence.intendedAddress,'bcrt1qB');
  assert.equal(record.evidence.psbtMatched,false);
  assert(record.events.some(e=>e.step==='signed'));
  const replay=await f.finish(await f.request({action:'send',node:'A',to:'bcrt1qC',amount:1,intentId:id}));
  assert.equal(replay.status,'failed');assert.equal(replay.events.some(e=>e.step==='signed'),false);
 }finally{await f.close();}
});
test('removed manual mining action is rejected without generating a block',async()=>{
 const f=await fixture('protected');try{
  for(const role of ['admin','A']){
   assert.equal((await f.request({action:'mine',node:'A',count:1},role)).status,400);
  }
  const state=await(await f.request()).json();
  assert.equal(state.busy,null);assert.deepEqual(state.history,[]);
  await assert.rejects(readFile(path.join(f.root,'mined.json')),{code:'ENOENT'});
  await assert.rejects(readFile(path.join(f.root,'calls.json')),{code:'ENOENT'});
 }finally{await f.close();}
});

test('normal protected API, role checks and proxy origin allowlist',async()=>{
 const f=await fixture('protected');try{
  const id=await f.intent();
  assert.equal((await f.request({action:'bootstrap'},'A')).status,403);
  assert.equal((await f.request({action:'send',node:'B',to:'bcrt1qC',amount:1,intentId:id},'A')).status,403);
  assert.equal((await f.request(null,'admin','http://127.0.0.1:18080')).status,200);
  assert.equal((await f.request(null,'admin','http://untrusted.invalid')).status,403);
  const record=await f.finish(await f.request({action:'send',node:'A',to:'bcrt1qB',amount:1,intentId:id,sendMode:'vulnerable'}));
  assert.equal(record.status,'passed');assert.equal(record.sendMode,'protected');
  assert.equal(record.evidence.address,'bcrt1qB');assert.equal(record.evidence.psbtMatched,true);
  assert.deepEqual(JSON.parse(await readFile(path.join(f.root,'mined.json'),'utf8')),{node:'A',count:1});
  assert.equal(record.events.find(e=>e.step==='confirmed').data.confirmations,1);
  assert.equal(record.evidence.block,'test-block');
 }finally{await f.close();}
});

for(const mode of ['protected','vulnerable'])test(`v2 API end-to-end in ${mode} mode`,async()=>{
 const f=await fixture(mode,2);try{
  const id=await f.intent();const to=mode==='protected'?'bcrt1qB':'bcrt1qC';
  const r=await f.finish(await f.request({action:'send',node:'A',to,amount:1,intentId:id}));
  assert.equal(r.status,'passed');assert.equal(r.evidence.address,to);
  const outputs=r.events.find(e=>e.step==='psbt-outputs').data.outputs;
  assert.equal(outputs[0].address,to);assert.equal(outputs[1].change,true);
 }finally{await f.close();}
});
for(const mode of ['protected','vulnerable'])test(`unreadable v2 never signs in ${mode} mode`,async()=>{
 const f=await fixture(mode,99);try{
  const id=await f.intent();const r=await f.finish(await f.request({action:'send',node:'A',to:'bcrt1qB',amount:1,intentId:id}));
  assert.equal(r.status,'failed');
  assert.equal(r.events.find(e=>e.step==='psbt-check').data.outcome,'error');
  const calls=JSON.parse(await readFile(path.join(f.root,'calls.json'),'utf8'));
  assert.equal(calls.includes('walletprocesspsbt'),false);assert.equal(calls.includes('sendrawtransaction'),false);
 }finally{await f.close();}
});

test('transport comparison is admin-only and requires the dedicated TLS server',async()=>{
 const f=await fixture('protected');try{
  for(const role of ['A','B','C'])assert.equal((await f.request({action:'transport-compare'},role)).status,403);
  const record=await f.finish(await f.request({action:'transport-compare'}));
  assert.equal(record.status,'failed');assert.match(record.error,/start-transport-lab/);
  assert.equal((await f.request({node:'A',to:'bcrt1qB',amount:1,action:'send'},'admin',undefined,undefined,'transport-probe')).status,400);
  await assert.rejects(readFile(path.join(f.root,'calls.json')),{code:'ENOENT'});
 }finally{await f.close();}
});

for(const version of [0,2])test(`complete decoded PSBT v${version} is persisted, owner-scoped and survives restart`,async()=>{
 const f=await fixture('protected',version);try{
  const token=await f.session(false,'A');
  const record=await f.finish(await f.request({action:'send',node:'A',to:'bcrt1qB',amount:1},'A',undefined,token));
  assert.equal(record.status,'passed');
  const summary=record.events.find(event=>event.step==='psbt-decoded');
  assert.deepEqual(summary.data,{node:'A',available:true});
  const endpoint='psbt/'+record.traceId;
  const check=async(role)=>{
    const response=await f.request(null,role,undefined,undefined,endpoint);
    assert.equal(response.status,200);
    assert.equal(response.headers.get('X-Experiment-ID'),record.traceId);
    const snapshot=await response.json();
    assert.deepEqual(snapshot,{traceId:record.traceId,node:'A',decoded:expectedDecoded(version)});
  };
  await check('A');await check('admin');
  for(const role of ['B','C'])assert.equal((await f.request(null,role,undefined,undefined,endpoint)).status,403);
  assert.equal((await f.request(null,'A',undefined,undefined,endpoint,{Authorization:''})).status,401);
  assert.equal((await f.request(null,'admin',undefined,undefined,'psbt/EXP-999999')).status,404);
  const state=await(await f.request()).json();
  assert.equal(JSON.stringify(state).includes('complete-rpc-result'),false,'polling state must not include full decoded metadata');
  const saved=JSON.parse(await readFile(path.join(f.root,'.local/history.json'),'utf8'));
  const stored=saved.find(item=>item.traceId===record.traceId).events.find(event=>event.step==='psbt-decoded');
  assert.equal(stored.traceId,record.traceId);
  assert.deepEqual(stored.data,{node:'A',decoded:expectedDecoded(version)});
  const steps=record.events.map(event=>event.step);
  assert(steps.indexOf('psbt-decoded')<steps.indexOf('signed'),'snapshot must precede signing');
  await f.restart();
  await check('A');await check('admin');
 }finally{await f.close();}
});

test('separate execution IDs retain B and C decoded outputs without replacing an earlier snapshot',async()=>{
 const f=await fixture('protected');try{
  const token=await f.session(false,'A');
  const records=[];
  for(const to of ['bcrt1qB','bcrt1qC']){
    records.push(await f.finish(await f.request({action:'send',node:'A',to,amount:1},'A',undefined,token)));
  }
  assert.notEqual(records[0].traceId,records[1].traceId);
  for(const [index,to] of ['bcrt1qB','bcrt1qC'].entries()){
    const response=await f.request(null,'A',undefined,undefined,'psbt/'+records[index].traceId);
    assert.equal(response.status,200);
    assert.deepEqual((await response.json()).decoded,expectedDecoded(0,to));
  }
 }finally{await f.close();}
});

test('intent rejection before PSBT creation has no decoded snapshot to retrieve',async()=>{
 const f=await fixture('protected');try{
  const intentId=await f.intent();
  const record=await f.finish(await f.request({action:'send',node:'A',to:'bcrt1qC',amount:1,intentId}));
  assert.equal(record.status,'failed');assert.equal(record.evidence.failureStage,'intent');
  assert.equal(record.events.some(event=>event.step==='psbt-decoded'),false);
  assert.equal((await f.request(null,'admin',undefined,undefined,'psbt/'+record.traceId)).status,404);
  await assert.rejects(readFile(path.join(f.root,'calls.json')),{code:'ENOENT'});
 }finally{await f.close();}
});

for(const [label,version,evidenceCase] of [['mismatched recipient',0,{psbtAddress:'bcrt1qC'}],['unreadable output schema',99,{}]]){
 test(`decoded snapshot survives a PSBT rejection for ${label} without signing`,async()=>{
  const f=await fixture('protected',version,'normal',evidenceCase);try{
    const intentId=await f.intent();
    const record=await f.finish(await f.request({action:'send',node:'A',to:'bcrt1qB',amount:1,intentId}));
    assert.equal(record.status,'failed');assert.equal(record.evidence.failureStage,'psbt');
    const response=await f.request(null,'admin',undefined,undefined,'psbt/'+record.traceId);
    assert.equal(response.status,200);
    assert.deepEqual((await response.json()).decoded,expectedDecoded(version,evidenceCase.psbtAddress || 'bcrt1qB'));
    const steps=record.events.map(event=>event.step);
    assert(steps.indexOf('psbt-decoded')>=0 && steps.indexOf('psbt-decoded')<steps.indexOf('psbt-check'));
    const calls=JSON.parse(await readFile(path.join(f.root,'calls.json'),'utf8'));
    assert.equal(calls.includes('walletprocesspsbt'),false);assert.equal(calls.includes('sendrawtransaction'),false);
  }finally{await f.close();}
 });
}

test('running jobs expose only decoded PSBT availability while preserving on-demand access',async()=>{
 const f=await fixture('protected',0,'normal',{signingDelayMs:1000});try{
  const token=await f.session(false,'A');
  const response=await f.request({action:'send',node:'A',to:'bcrt1qB',amount:1},'A',undefined,token);
  assert.equal(response.status,202);
  const queued=await response.clone().json();
  let running;
  for(let i=0;i<200;i++){
    const state=await(await f.request()).json();
    if(state.busy?.id===queued.id && state.busy.events.some(event=>event.step==='psbt-decoded')){running=state.busy;break;}
    await new Promise(resolve=>setTimeout(resolve,10));
  }
  assert(running,'snapshot should be observable while signing is running');
  assert.deepEqual(running.events.find(event=>event.step==='psbt-decoded').data,{node:'A',available:true});
  assert.equal(JSON.stringify(running).includes('complete-rpc-result'),false);
  const snapshot=await f.request(null,'A',undefined,undefined,'psbt/'+queued.traceId);
  assert.equal(snapshot.status,200);assert.deepEqual((await snapshot.json()).decoded,expectedDecoded(0));
  assert.equal((await f.finish(response)).status,'passed');
 }finally{await f.close();}
});
