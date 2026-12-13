import test from 'node:test';
import assert from 'node:assert/strict';
import {checkIntent, verifyPsbt, validateIntentRecord, verifyChangeOwnership} from './intent.mjs';

const original = {node:'A',address:'bcrt1qoriginal',amount:1};

test('HTTP MITM address change is rejected before signing',()=>{
 assert.throws(()=>checkIntent(original,{node:'A',to:'bcrt1qattacker',amount:1}),/송금 의도 무결성 검증 실패/);
});

test('PSBT recipient address and amount must match trusted intent',()=>{
 const good={tx:{vout:[{value:1,scriptPubKey:{address:'bcrt1qoriginal'}},{value:0.5,scriptPubKey:{address:'bcrt1qchange'}}]}};
 assert.equal(verifyPsbt(good,original,1).recipient,'bcrt1qoriginal');
 assert.throws(()=>verifyPsbt({tx:{vout:[{value:1,scriptPubKey:{address:'bcrt1qattacker'}}]}},original,-1),/PSBT 검증 실패/);
 assert.throws(()=>verifyPsbt({tx:{vout:[{value:0.9,scriptPubKey:{address:'bcrt1qoriginal'}}]}},original,-1),/PSBT 검증 실패/);
});

const v2 = (address=original.address, amount=1) => ({psbt_version:2, output_count:2, outputs:[
 {amount,script:{address,hex:'0014abcd'}},
 {amount:0.5,script:{address:'bcrt1qchange',hex:'0014defa'},bip32_derivs:[]}
]});

test('Core v2 outputs without tx.vout verify with change at position 1',()=>{
 assert.equal(verifyPsbt(v2(),original,1).recipient,original.address);
 assert.throws(()=>verifyPsbt(v2('bcrt1qattacker'),original,1),{code:'PSBT_OUTPUT_MISMATCH'});
 assert.throws(()=>verifyPsbt(v2(original.address,0.9),original,1),{code:'PSBT_OUTPUT_MISMATCH'});
});

test('v2 supports change at position 0 and no change',()=>{
 const d=v2();d.outputs.reverse();
 assert.equal(verifyPsbt(d,original,0).recipient,original.address);
 assert.equal(verifyPsbt({...v2(),output_count:1,outputs:[v2().outputs[0]]},original,-1).amount,1);
});

test('unknown or incomplete output formats and invalid change indices fail closed',()=>{
 const bad=[{}, {psbt_version:3,tx:{vout:[]}}, {...v2(),output_count:3},
 {...v2(),outputs:[{amount:1,script:'0014abcd'},v2().outputs[1]]},
 {...v2(),outputs:[{script:{address:original.address}},v2().outputs[1]]}];
 for(const d of bad)assert.throws(()=>verifyPsbt(d,original,1),{code:'PSBT_SCHEMA_UNSUPPORTED'});
 for(const pos of [-2,2,1.5,'1'])assert.throws(()=>verifyPsbt(v2(),original,pos),{code:'PSBT_SCHEMA_UNSUPPORTED'});
});

test('trusted intent records reject malformed values and future timestamps',()=>{
 const now=1_800_000_000_000;
 assert.equal(validateIntentRecord({...original,createdAt:now},now).address,original.address);
 for(const bad of [
  {...original,createdAt:now+120_000},
  {...original,amount:NaN,createdAt:now},
  {...original,node:'X',createdAt:now},
  {...original,address:'',createdAt:now}
 ]) assert.throws(()=>validateIntentRecord(bad,now),{code:'INTENT_INVALID'});
});

test('trusted intent records expire after 15 minutes',()=>{
 const now=1_800_000_000_000;
 assert.throws(()=>validateIntentRecord({...original,createdAt:now-15*60*1000-1},now),{code:'INTENT_EXPIRED'});
});
test('change ownership must belong to sender internal wallet', async()=>{
 const log=()=>{};
 await verifyChangeOwnership('A',v2(),1,log,async(n,m,p,w)=>{assert.deepEqual([n,m,p,w],['A','getaddressinfo',['bcrt1qchange'],true]);return {ismine:true,ischange:true};});
 for(const info of [{ismine:false,ischange:true},{ismine:true,ischange:false},{ismine:true,ischange:true,iswatchonly:true},{}]) await assert.rejects(verifyChangeOwnership('A',v2(),1,log,async()=>info),{code:'PSBT_CHANGE_MISMATCH'});
 await assert.rejects(verifyChangeOwnership('A',v2(),1,log,async()=>{throw Error('RPC unavailable');}),{code:'PSBT_CHANGE_CHECK_ERROR'});
 await verifyChangeOwnership('A',{tx:{vout:[{value:1,scriptPubKey:{address:original.address}}]}},-1,log,async()=>{throw Error('unexpected RPC');});
});
