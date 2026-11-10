import test from 'node:test';
import assert from 'node:assert/strict';
import {readSendMode, inspectBeforeSigning} from './send-policy.mjs';
const intent = {node:'A', address:'bcrt1qB', amount:1};
const request = {node:'A', to:'bcrt1qB', amount:1};
const psbt = address => ({decoded:{tx:{vout:[{value:1,scriptPubKey:{address}}]}},changePosition:-1});
test('default is protected and unknown modes are rejected', () => {
  assert.equal(readSendMode(), 'protected');
  assert.throws(() => readSendMode('anything'));
});
test('normal intent and PSBT pass in both modes', () => {
  for (const mode of ['protected','vulnerable']) {
    assert.equal(inspectBeforeSigning(mode,'intent',intent,request,()=>{}).matched,true);
    assert.equal(inspectBeforeSigning(mode,'psbt',intent,psbt(intent.address),()=>{}).matched,true);
  }
});
test('protected rejects HTTP recipient mutation and records its stage', () => {
  const events=[];
  assert.throws(()=>inspectBeforeSigning('protected','intent',intent,{...request,to:'bcrt1qC'},(step,data)=>events.push({step,data})),/의도 무결성/);
  assert.equal(events[0].step,'intent-check');
  assert.equal(events[0].data.enforced,true);
  assert.equal(events[0].data.matched,false);
});
test('vulnerable deliberately records but does not enforce both comparisons', () => {
  assert.equal(inspectBeforeSigning('vulnerable','intent',intent,{...request,to:'bcrt1qC'},()=>{}).matched,false);
  assert.equal(inspectBeforeSigning('vulnerable','psbt',intent,psbt('bcrt1qC'),()=>{}).matched,false);
});
test('protected rejects PSBT output mutation even when HTTP intent was correct', () => {
  assert.throws(()=>inspectBeforeSigning('protected','psbt',intent,psbt('bcrt1qC'),()=>{}),/PSBT 검증 실패/);
});

test('unreadable PSBT is an error and cannot be bypassed in either mode',()=>{
 for(const mode of ['protected','vulnerable']){
  const events=[];
  assert.throws(()=>inspectBeforeSigning(mode,'psbt',intent,{decoded:{psbt_version:2},changePosition:1},(step,data)=>events.push(data)),{code:'PSBT_SCHEMA_UNSUPPORTED'});
  assert.equal(events[0].matched,null);assert.equal(events[0].outcome,'error');assert.equal(events[0].enforced,true);
 }
});
