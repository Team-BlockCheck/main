// API control-flow checks with a fake Core adapter, NOT real blockchain validation.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,mkdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';

async function fixture(mode, version=0) {
  const root = await mkdtemp(path.join(tmpdir(),'blockcheck-http-'));
  for (const name of ['index.mjs','intent.mjs','send-policy.mjs']) {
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
export const mine = async()=>['test-block'];
export const fundNode = async()=>({});
export const zeroNodeBalance = async()=>({});
export const address = async n=>'bcrt1q'+n;
export const receivingAddress = address;
export const snapshot = async()=>nodes.map(id=>({id,online:true,balance:10}));
let recipient; const calls=[];
export async function rpc(n,method,params) {
 calls.push(method); await writeFile(root+'/calls.json',JSON.stringify(calls));
 if(method==='validateaddress')return {isvalid:true,iswitness:true};
 if(method==='walletcreatefundedpsbt'){recipient=Object.keys(params[1][0])[0];return {psbt:'unsigned',changepos:${version === 2 ? 1 : -1},fee:0.00001};}
 if(method==='decodepsbt')return ${version == 2 ? "{psbt_version:2,output_count:2,outputs:[{amount:1,script:{address:recipient,hex:'0014abcd'}},{amount:0.5,script:{address:'bcrt1qchange',hex:'0014defa'},bip32_derivs:[]}]}" : version == 99 ? "{psbt_version:2,output_count:1,outputs:[{amount:1,script:'0014abcd'}]}" : "{tx:{vout:[{value:1,scriptPubKey:{address:recipient}}]}}"};
 if(method==='walletprocesspsbt')return {complete:true,psbt:'signed'};
 if(method==='finalizepsbt')return {complete:true,hex:'0011'};
 if(method==='sendrawtransaction')return 'test-txid';
 if(method==='gettransaction')return {confirmations:1,fee:-0.00001};
 throw new Error('Unexpected fixture call '+method);
}
`);
  await writeFile(path.join(root,'experiments.mjs'), "export const scenarios=[];export const bootstrap=async()=>({});export const runScenario=async()=>({});");
  const child = spawn(process.execPath,[path.join(root,'index.mjs')],{
    env:{...process.env,LAB_TEST_DATA:'',LAB_SEND_MODE:mode,LAB_HOST:'127.0.0.1',LAB_PORT:'0',LAB_ORIGINS:'http://127.0.0.1:18080'},stdio:['ignore','pipe','pipe']
  });
  let output=''; let errors='';
  child.stdout.on('data',d=>output+=d);
  child.stderr.on('data',d=>errors+=d);
  let port;
  for(let i=0;i<200;i++){
    const found=output.match(/Regtest Lab: http:\/\/127\.0\.0\.1:(\d+)/);
    if(found){port=Number(found[1]);break;}
    if(child.exitCode!==null)throw new Error(errors);
    await new Promise(r=>setTimeout(r,10));
  }
  if(!port)throw new Error('Fixture did not start: '+errors);
  const keys=JSON.parse(await readFile(path.join(root,'.local/access.json'),'utf8'));
  const request=async(payload,role='admin',origin)=>{
    const headers={Authorization:'Bearer '+keys[role]};
    if(origin)headers.Origin=origin;
    if(payload)headers['Content-Type']='application/json';
    return fetch('http://127.0.0.1:'+port+'/api/'+(payload?'actions':'state'),{
      method:payload?'POST':'GET',headers,...(payload?{body:JSON.stringify({confirm:'REGTEST',...payload})}:{})
    });
  };
  const intent=async()=>{
    const id='a'.repeat(32);await mkdir(path.join(root,'.local/trusted-intents'),{recursive:true});
    await writeFile(path.join(root,'.local/trusted-intents',id+'.json'),JSON.stringify({node:'A',address:'bcrt1qB',amount:1,createdAt:Date.now()}));return id;
  };
  const finish=async response=>{
    assert.equal(response.status,202);
    const {id}=await response.json();
    for(let i=0;i<200;i++){
      const state=await(await request()).json();const record=state.history.find(r=>r.id===id);
      if(record)return record;
      await new Promise(r=>setTimeout(r,10));
    }throw new Error('Job timeout');
  };
  const close=async()=>{child.kill();await new Promise(r=>child.exitCode!==null?r():child.once('exit',r));await rm(root,{recursive:true,force:true});};
  return {root,request,intent,finish,close};
}

test('protected API blocks altered recipient before any PSBT or signing RPC',async()=>{
 const f=await fixture('protected');try{
  const id=await f.intent();
  const record=await f.finish(await f.request({action:'send',node:'A',to:'bcrt1qC',amount:1,intentId:id}));
  assert.equal(record.status,'failed');
  assert(record.events.some(e=>e.step==='intent-check'&&!e.data.matched&&e.data.enforced));
  assert.equal(record.events.some(e=>e.step==='transfer'),false);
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
test('normal protected API, role checks and proxy origin allowlist',async()=>{
 const f=await fixture('protected');try{
  const id=await f.intent();
  assert.equal((await f.request({action:'mine',node:'A',count:1},'A')).status,403);
  assert.equal((await f.request({action:'send',node:'B',to:'bcrt1qC',amount:1,intentId:id},'A')).status,403);
  assert.equal((await f.request(null,'admin','http://127.0.0.1:18080')).status,200);
  assert.equal((await f.request(null,'admin','http://untrusted.invalid')).status,403);
  const record=await f.finish(await f.request({action:'send',node:'A',to:'bcrt1qB',amount:1,intentId:id,sendMode:'vulnerable'}));
  assert.equal(record.status,'passed');assert.equal(record.sendMode,'protected');
  assert.equal(record.evidence.address,'bcrt1qB');assert.equal(record.evidence.psbtMatched,true);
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
