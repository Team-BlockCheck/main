import React, { useState, useEffect, useRef } from 'react';
import { View, Text, TextInput, Pressable, ScrollView, Modal, StyleSheet, useWindowDimensions, Platform, StatusBar } from 'react-native';

const palette = { bg: '#f5f6f8', panel: '#ffffff', border: '#dce2e9', text: '#202a36', muted: '#687484', green: '#365d85', orange: '#9b562f' };
const names = { bootstrap: '테스트 시작', recover: '연결 복구', fund: '10 BTC 추가', zero: '잔액 몰수', reset: '전체 데이터 초기화', send: '코인 보내기', partition: '네트워크 분리', fork: '블록체인 포크', reorg: '체인 재구성', 'double-spend': '이중 지불', signature: '잘못된 서명 검증', block: '변조 블록 검증', majority: '51% 공격 원리', network: '네트워크 제한 실습' };
Object.assign(names, { 'transport-compare': 'HTTP/HTTPS 비교', 'postsign-prepare': '원본 거래 준비', 'postsign-mutate': '수신 주소 변경', 'postsign-verify': '검증 결과 비교', 'psbt-mutation-test': 'PSBT 출력 변조 검증' });
const money = value => value == null ? "'초기 설정 필요'" : `${Number(value).toLocaleString('en-US', { maximumFractionDigits: 8 })} BTC`;
const observedMoney = value => typeof value === 'number' && Number.isFinite(value) ? money(value) : '조회 불가';
const postsignRecordEvidence = record => record?.evidence || record?.events?.find(event => event.step === 'postsign-result')?.data;
function historySummary(record) {
  if (record.kind === 'transport-compare') return '요청 주소와 인증서 검사 결과';
  if (record.kind === 'psbt-mutation-test') return 'B를 의도한 원본과 C로 생성한 실제 PSBT 출력 비교';
  if (record.kind?.startsWith('postsign-')) { const evidence = postsignRecordEvidence(record); return `서명 후 변조 검증${evidence?.amount != null ? ` / ${money(evidence.amount)}` : ''}`; }
  const transfer = record.evidence || record.events?.find(event => event.step === 'transfer')?.data;
  if (record.kind === 'send' && transfer?.from && transfer?.amount != null) {
    return `노드 ${transfer.from} → ${transfer.to ? `노드 ${transfer.to}` : '외부 주소'} / ${money(transfer.amount)}`;
  }
  return record.role === 'admin' ? '관리자' : `노드 ${record.role}`;
}
function Button({ title, onPress, disabled, secondary, danger, compact, style }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled: !!disabled }} disabled={disabled} onPress={onPress} style={({ pressed }) => [s.button, secondary && s.secondary, danger && s.danger, compact && s.compactButton, style, (disabled || pressed) && s.buttonDimmed]}><Text style={[s.buttonText, secondary && { color: palette.text }]}>{title}</Text></Pressable>;
}
function Tag({ children, warning, neutral }) { return <Text style={[s.tag, neutral && { color: palette.muted }, warning && { color: palette.orange }]}>{children}</Text>; }
function Field({ style, ...props }) { return <TextInput placeholderTextColor="#8b939d" autoCapitalize="none" autoCorrect={false} style={[s.input, style]} {...props} />; }
function CardHeading({ title, description }) {
  return <View style={s.cardHeading}><Text style={s.cardTitle}>{title}</Text>{!!description && <Text style={s.body}>{description}</Text>}</View>;
}
function InfoRow({ label, value, mono = false }) {
  return <View style={s.infoRow}><Text style={s.infoLabel}>{label}</Text><Text selectable={mono} style={[s.infoValue, mono && s.mono]}>{value ?? '—'}</Text></View>;
}
function AddressValue({ label, value, note }) {
  return <View style={s.fieldGroup}><Text style={s.label}>{label}</Text><Text selectable style={[s.mono, s.codeBlock]}>{value}</Text>{!!note && <Text style={s.caption}>{note}</Text>}</View>;
}
function NodeSelector({ value, onChange, choices = ['A', 'B', 'C'] }) {
  return <View style={s.nodeChoices}>{choices.map(n => <Button key={n} title={`노드 ${n}`} secondary={value !== n} onPress={() => onChange(n)} style={s.nodeChoice} />)}</View>;
}
function NodeSummary({ node, wide = false, onPress }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={`노드 ${node.id} 상세 보기`} onPress={onPress} style={[s.nodeRow, !wide && s.nodeRowStacked]}>
    <View style={[s.nodeIdentity, !wide && s.nodeIdentityStacked]}><Text style={s.subheading}>노드 {node.id}</Text><Tag warning={!node.online || !node.active}>{!node.online ? '연결 안 됨' : node.active ? '연결됨' : '분리됨'}</Tag></View>
    <View style={[s.nodeMetrics, !wide && s.nodeMetricsStacked]}>{[['블록', node.height], ['피어', node.peers?.length], ['미확정', node.mempool?.length]].map(([label, value]) => <View key={label} style={s.nodeMetric}><Text style={s.caption}>{label}</Text><Text style={s.metricValue}>{value ?? '—'}</Text></View>)}</View>
    <View style={[s.nodeBalance, !wide && s.nodeBalanceStacked]}><Text style={s.caption}>잔액</Text><Text style={s.balanceSmall}>{money(node.balance)}</Text></View>
  </Pressable>;
}
function TransferEvidence({record}) {
  if (!record || record.kind !== 'send') return null;
  const event = step => record.events?.find(e => e.step === step)?.data;
  const evidence = record.evidence || {};
  const plan = event('transfer-plan');
  const intent = event('intent-check');
  const psbt = event('psbt-check');
  const receipt = event('confirmed');
  const transfer = event('transfer');
  const actual = evidence.actualTransaction;
  const hasActual = ['finalized-transaction', 'confirmed-transaction'].includes(actual?.source);
  const mempool = evidence.mempoolObservation || event('mempool-observed');
  const balances = evidence.balances || event('balances-after');
  const signed = evidence.signed ?? !!event('signed');
  const submitted = evidence.submitted ?? !!transfer;
  const signingAttempted = evidence.signingAttempted ?? signed;
  const broadcastAttempted = evidence.broadcastAttempted ?? submitted;
  const block = evidence.block || receipt?.block;
  const confirmations = evidence.confirmations ?? receipt?.confirmations;
  const txid = actual?.txid || evidence.txid || receipt?.txid || transfer?.txid;
  const requestAddress = plan?.requested?.address || evidence.requestAddress;
  const requestAmount = plan?.requested?.amount ?? evidence.requestAmount;
  const psbtLab = record.psbtLab ?? (record.sendMode !== 'standard');
  const text = c => !c ? '실행 안 됨' : c.outcome === 'error' || c.matched === null || c.reason?.startsWith('PSBT 출력 검증 불가') ? '검사 불가, 처리 중단' : c.matched ? '일치' : c.enforced ? '불일치, 서명 차단' : '불일치 (차단 안 함)';
  const mempoolStatus = !mempool ? '기록 없음' : mempool.complete ? '목록에서 확인' : mempool.timedOut ? '관찰 종료, 노드별 결과 확인' : '노드별 결과 확인';
  const stages = { intent: '원래 송금 내용 확인', 'address-validation': '주소 확인', psbt: 'PSBT 확인', sign: '서명', 'signed-transaction': '서명된 거래 확인', broadcast: '노드 제출', mempool: '미확정 거래 확인', confirm: '블록 포함 확인' };
  return <View style={s.evidenceSection}>
    <CardHeading title="송금 상세" />
    <View style={s.spread}><Text style={s.subheading}>{!psbtLab ? '일반 송금' : record.sendMode === 'vulnerable' ? '검증 미적용' : 'PSBT 검증 실습'}</Text><Tag warning={record.status !== 'passed'}>{record.status === 'passed' ? '완료' : record.status === 'running' ? '진행 중' : '실패'}</Tag></View>
    <View style={s.infoGroup}>
      <InfoRow label="요청 수신" value="확인" />
      <InfoRow label="전자서명" value={signed ? '완료' : signingAttempted ? '완료 여부 미확인' : '실행 안 됨'} />
      <InfoRow label="노드 제출" value={submitted ? '수락 확인' : broadcastAttempted ? '수락 여부 미확인' : '실행 안 됨'} />
      <InfoRow label="미확정 거래" value={mempoolStatus} />
      <InfoRow label="블록 포함" value={evidence.blockVerified === true ? '확인' : '미확인'} />
    </View>
    {plan?.intended && <View style={s.section}><AddressValue label="원래 수신 주소" value={plan.intended.address} /><InfoRow label="원래 송금액" value={observedMoney(plan.intended.amount)} /></View>}
    {requestAddress && <View style={s.section}><AddressValue label="서버 수신 주소" value={requestAddress} /><InfoRow label="요청 금액" value={observedMoney(requestAmount)} /></View>}
    {psbtLab && <View style={s.infoGroup}><InfoRow label="원래 내용 검사" value={text(intent)} /><InfoRow label="PSBT 출력 검사" value={text(psbt)} /></View>}
    {hasActual ? <>
      <AddressValue label="실제 수신 주소" value={actual.address} note={actual.source === 'confirmed-transaction' ? '블록에 기록된 거래에서 확인한 주소입니다.' : '서명된 거래에서 확인한 주소입니다.'} />
      <InfoRow label="거래 금액" value={observedMoney(actual.amount)} />
      {actual.outputs?.filter(output => output.change).map(output => <View key={output.index} style={s.section}><AddressValue label={`거스름돈 주소 (출력 ${output.index})`} value={output.address} /><InfoRow label="거스름돈" value={observedMoney(output.amount)} /></View>)}
    </> : receipt ? <>
      <AddressValue label="요청에 적힌 주소" value={receipt.address} note="이전 기록에는 실제 거래 출력이 저장되지 않았습니다." />
    </> : <Text style={s.caption}>실제 거래 출력 기록이 없습니다.</Text>}
    {!!txid && <AddressValue label="거래 ID (TXID)" value={txid} />}
    {!!mempool?.nodes?.length && <View style={s.section}><Text style={s.subheading}>노드별 미확정 거래</Text>{mempool.nodes.map(node => <View key={node.node} style={s.section}><InfoRow label={`노드 ${node.node}`} value={node.seen === true ? '확인' : node.seen === false ? '관찰되지 않음' : '조회 불가'} />{!!node.firstSeenAt && <Text style={s.caption}>최초 확인 {new Date(node.firstSeenAt).toLocaleString('ko-KR')}</Text>}{!!node.error && <Text style={s.caption}>{node.error}</Text>}</View>)}</View>}
    {!!mempool?.nodes?.some(node => node.seen === false) && <Text style={s.caption}>미관찰만으로 거래 전달 실패를 판단할 수는 없습니다.</Text>}
    {!!block && <View style={s.section}><AddressValue label="블록 해시" value={block} /><InfoRow label="확인 수" value={confirmations ?? '미확인'} /></View>}
    {evidence.blockedBeforeSigning === true && <Text style={s.notice}>서명 전 차단. 거래를 제출하지 않았습니다.</Text>}
    {!!evidence.failureStage && <InfoRow label="중단 단계" value={stages[evidence.failureStage] || evidence.failureStage} />}
    {!!balances?.length && <View style={s.section}><Text style={s.subheading}>잔액 변화</Text>{balances.map(b => <View key={b.node} style={s.balanceGroup}><Text style={s.label}>노드 {b.node}</Text><View style={s.balanceColumns}>{[['이전', observedMoney(b.before)], ['이후', observedMoney(b.after)], ['증감', b.delta == null ? '미확인' : `${b.delta > 0 ? '+' : ''}${b.delta} BTC`]].map(([label, value]) => <View key={label} style={s.balanceColumn}><Text style={s.caption}>{label}</Text><Text style={s.balanceValue}>{value}</Text></View>)}</View></View>)}</View>}
    {evidence.balanceUnchanged === true && <Text style={s.caption}>잔액 변화 없음</Text>}
    {evidence.balanceUnchanged === null && <Text style={s.caption}>일부 잔액을 조회하지 못했습니다.</Text>}
    {!!record.error && <Text style={s.errorText}>{record.error}</Text>}
  </View>;
}
function PsbtMutationEvidence({ record }) {
  if (!record || record.kind !== 'psbt-mutation-test') return null;
  const plan = record.events?.find(event => event.step === 'psbt-mutation-plan')?.data || {};
  const check = record.events?.find(event => event.step === 'psbt-check')?.data || {};
  const result = record.evidence || record.events?.find(event => event.step === 'psbt-mutation-result')?.data || {};
  return <View style={s.evidenceSection}>
    <CardHeading title="PSBT 서명 전 출력 변조 검증" description="Bitcoin Core가 생성한 PSBT의 실제 출력 주소를 신뢰된 로컬 송금 의도와 비교합니다." />
    <View style={s.infoGroup}>
      <InfoRow label="원래 송금 의도" value="노드 A → 노드 B" />
      <AddressValue label="신뢰된 원래 수신 주소" value={plan.intended?.address || result.intendedAddress} />
      <AddressValue label="PSBT에 기록된 수신 주소" value={plan.psbt?.address || result.psbtAddress} />
      <InfoRow label="검증 결과" value={check.matched === false && check.code === 'PSBT_OUTPUT_MISMATCH' ? '불일치 감지 / 서명 차단' : result.detected ? '불일치 감지 / 서명 차단' : '확인 필요'} />
      <InfoRow label="거부 코드" value={check.code || (result.detected ? 'PSBT_OUTPUT_MISMATCH' : '—')} />
      <InfoRow label="서명 시도" value={result.signingAttempted === false ? '실행 안 됨' : '확인 필요'} />
      <InfoRow label="거래 전파" value={result.broadcastAttempted === false ? '실행 안 됨' : '확인 필요'} />
      <InfoRow label="원본 의도 재사용" value={result.intentConsumed === false ? '가능 (서명하지 않은 검사)' : '확인 필요'} />
    </View>
    {result.detected && <Text accessibilityRole="status" style={s.notice}>실제 PSBT의 수신 출력이 원래 의도와 달라 서명 전에 차단했습니다. 이 실험은 서명·거래 전파·블록 생성을 수행하지 않습니다.</Text>}
    {!!record.error && <Text style={s.errorText}>{record.error}</Text>}
  </View>;
}

function PostsignEvidence({ draft, wide = false }) {
  if (!draft) return null;
  const outcome = result => !result ? '검사 전' : result.allowed === true ? '허용' : result.allowed === false ? '거부' : '확인 필요';
  return <View style={s.evidenceSection}>
    <InfoRow label="준비한 거래" value={`노드 A → 노드 B / ${money(draft.amount)}`} />
    <View style={[s.postsignComparison, !wide && s.column]}>
      {[['original', '원본 거래', 'B'], ['mutated', '변조 거래', 'C']].map(([key, title, recipient]) => {
        const transaction = draft[key];
        const result = draft.results?.[key];
        return <View key={key} style={[s.postsignTransaction, !wide && s.postsignTransactionStacked]}>
          <View style={s.spread}><Text style={s.subheading}>{title}</Text><Tag warning={result?.allowed === false} neutral={result?.allowed == null}>{outcome(result)}</Tag></View>
          {transaction ? <>
            <InfoRow label="수신" value={`노드 ${recipient} / ${money(transaction.amount ?? draft.amount)}`} />
            <AddressValue label="수신 주소" value={transaction.address} />
            {!!transaction.txid && <AddressValue label="거래 ID (TXID)" value={transaction.txid} />}
          </> : <Text style={s.caption}>수신 주소를 바꾸면 표시됩니다.</Text>}
          {!!result?.['reject-reason'] && <AddressValue label="거부 사유" value={result['reject-reason']} />}
        </View>;
      })}
    </View>
    {!!draft.mutated && <InfoRow label="기존 서명 보존" value={draft.signaturesPreserved === true ? '확인' : draft.signaturesPreserved === false ? '보존되지 않음' : '미확인'} />}
    {draft.stage === 'verified' && <Text accessibilityRole="status" style={s.notice}>{draft.outcome === 'signature-rejected' ? '원본 허용 / 변조 거래 서명 검증 실패' : '서명 검증에 따른 거부를 확인하지 못했습니다. 거부 사유를 확인하세요.'}</Text>}
  </View>;
}
function TransportEvidence({ record }) {
  if (!record || record.kind !== 'transport-compare') return null;
  const result = record.evidence || record.events?.find(e => e.step === 'transport-result')?.data;
  if (!result?.results) return <Text style={s.body}>{record.error || '통신 비교 준비 중'}</Text>;
  const caseNames = { 'http-direct': 'HTTP / 직접 연결', 'http-proxy': 'HTTP / 프록시 연결', 'https-direct': 'HTTPS / 직접 연결', 'https-proxy': 'HTTPS / 프록시 연결' };
  return <View style={s.evidenceSection}>
    <View style={s.spread}><Text style={s.cardTitle}>비교 결과</Text><Tag warning={result.outcome !== 'verified'}>{result.outcome === 'verified' ? '비교 완료' : '확인 필요'}</Tag></View>
    <InfoRow label="인증서 검사" value="Node.js 클라이언트" />
    <Text style={s.caption}>정상 서버 인증서만 신뢰하는 조건으로 검사합니다.</Text>
    {result.results.map(item => <View style={s.transportCase} key={item.id}>
      <View style={s.spread}><Text style={s.subheading}>{caseNames[item.id] || item.label}</Text><Tag warning={item.outcome !== 'verified'}>{item.outcome === 'verified' ? item.certificateBlocked ? '인증서 차단' : '확인' : item.outcome === 'unexpected-acceptance' ? '차단 안 됨' : '확인 필요'}</Tag></View>
      <AddressValue label="원래 B 주소" value={item.intendedRecipient} />
      {item.receivedRecipient ? <><AddressValue label="서버 수신 주소" value={item.receivedRecipient} /><InfoRow label="주소 변경" value={item.altered ? 'B → C' : '변경 없음'} /><InfoRow label="금액" value={money(item.amount)} /></> : <InfoRow label="수신 주소" value="확인되지 않음" />}
      {item.tlsProtocol && <InfoRow label="TLS 버전" value={item.tlsProtocol} />}
      {item.certificateBlocked && <Text style={s.caption}>인증서 검증에 실패해 요청 본문이 전달되지 않았습니다.</Text>}
      {!!item.errorCode && <AddressValue label="오류" value={`${item.errorCode}: ${item.error || ''}`} />}
    </View>)}
    <Text style={s.caption}>비교 요청은 실제 송금을 실행하지 않습니다. 프록시 인증서를 신뢰하면 HTTPS 요청도 가로챌 수 있습니다.</Text>
  </View>;
}
function PsbtSnapshot({ record, readSnapshot }) {
  const [snapshot, setSnapshot] = useState(null);
  const [expanded, setExpanded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const requestVersion = useRef(0);
  useEffect(() => () => { requestVersion.current++; }, []);
  if (!record || !['send', 'psbt-mutation-test'].includes(record.kind)) return null;
  const source = record.events?.find(event => event.step === 'psbt-decoded')?.data;
  const available = source?.available === true;
  if (!available || !record.traceId) return <Text style={s.caption}>{record.evidence?.blockedBeforeSigning && record.evidence?.failureStage === 'intent' ? 'PSBT 생성 전에 중단된 요청입니다.' : '이 기록에는 PSBT 원문이 없습니다.'}</Text>;
  async function load() {
    if (snapshot) return snapshot;
    const version = ++requestVersion.current;
    setLoading(true); setError('');
    try {
      const result = await readSnapshot(record.traceId, record.id);
      if (version !== requestVersion.current) return null;
      if (result.traceId !== record.traceId || result.node !== source.node || !result.decoded || typeof result.decoded !== 'object' || Array.isArray(result.decoded)) throw new Error('PSBT 원문 응답을 확인할 수 없습니다.');
      setSnapshot(result);
      return result;
    } catch (e) {
      if (version === requestVersion.current) setError(e.message);
      return null;
    } finally { if (version === requestVersion.current) setLoading(false); }
  }
  async function toggle() {
    if (expanded) { setExpanded(false); return; }
    const pending = load(), version = requestVersion.current;
    if (await pending && version === requestVersion.current) setExpanded(true);
  }
  async function save() {
    const pending = load(), version = requestVersion.current;
    const result = await pending;
    if (!result || version !== requestVersion.current || Platform.OS !== 'web') return;
    let objectUrl, link;
    try {
      objectUrl = URL.createObjectURL(new Blob([JSON.stringify(result.decoded, null, 2) + '\n'], { type: 'application/json;charset=utf-8' }));
      link = document.createElement('a');
      link.href = objectUrl; link.download = `${record.traceId}-decodepsbt.json`;
      document.body.appendChild(link); link.click();
    } catch { setError('JSON을 저장하지 못했습니다. 펼친 원문을 복사하세요.'); }
    finally { link?.remove(); if (objectUrl) setTimeout(() => URL.revokeObjectURL(objectUrl), 1000); }
  }
  return <View style={s.rawSection}>
    <View style={s.row}><Button title={loading ? '불러오는 중…' : expanded ? 'PSBT 원문 접기' : 'PSBT 원문 보기'} secondary compact disabled={loading} onPress={toggle} />{Platform.OS === 'web' && <Button title="JSON 저장" secondary compact disabled={loading} onPress={save} />}</View>
    {!!error && <Text accessibilityRole="alert" style={s.errorText}>{error}</Text>}
    {expanded && snapshot && <View style={s.fieldGroup}><Text style={s.caption}>decodepsbt 응답</Text><Text selectable style={[s.mono, s.codeBlock]}>{JSON.stringify(snapshot.decoded, null, 2)}</Text></View>}
  </View>;
}
export default function App() {
  const wide = useWindowDimensions().width > 900;
  const endpoint = Platform.OS === 'web' ? '' : 'http://192.168.0.10:8000';
  const [key, setKey] = useState('');
  const [psbtLab, setPsbtLab] = useState(false);
  const [loggingIn, setLoggingIn] = useState(false);
  const [connected, setConnected] = useState(false);
  const [state, setState] = useState(null);
  const [tab, setTab] = useState('overview');
  const [selected, setSelected] = useState('A');
  const [to, setTo] = useState('');
  const [fundTarget, setFundTarget] = useState('');
  const [amount, setAmount] = useState('1');
  const [intentId, setIntentId] = useState('');
  const [pending, setPending] = useState(null);
  const [error, setError] = useState('');
  const [detail, setDetail] = useState(null);
  const [rawVisible, setRawVisible] = useState(false);
  const [sending, setSending] = useState(false);
  const [postsignAmount, setPostsignAmount] = useState('1');
  const [postsignSending, setPostsignSending] = useState('');
  const [postsignError, setPostsignError] = useState('');
  const [postsignJob, setPostsignJob] = useState(null);
  const pageScroll = useRef(null);
  const detailIdentity = useRef(null);
  const sessionToken = useRef('');
  const refreshing = useRef(null);
  const auth = useRef(0);
  async function api(route, body) {
    const epoch = auth.current;
    let traceId;
    if (route === 'actions' && body) {
      const reservation = await api('trace', {});
      if (auth.current !== epoch) throw new Error('접속 정보가 변경되어 요청을 중단했습니다.');
      if (!/^EXP-\d{6,}$/.test(reservation.traceId || '')) throw new Error('실행 ID를 발급받지 못했습니다.');
      traceId = reservation.traceId;
    }
    try {
      const response = await fetch(`${endpoint.replace(/\/$/, '')}/api/${route}`, {
        method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${key.trim()}`, ...(sessionToken.current ? { 'X-Lab-Session': sessionToken.current } : {}), ...(traceId ? { 'X-Experiment-ID': traceId } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {})
      });
      const data = await response.json();
      if (!response.ok) throw Object.assign(new Error(data.error || `HTTP ${response.status}`), { traceId: data.traceId || response.headers.get('X-Experiment-ID') || traceId });
      return data;
    } catch (error) {
      const failedTraceId = error.traceId || traceId;
      if (failedTraceId) throw new Error(`${error.message} (실행 ID: ${failedTraceId})`);
      throw error;
    }
  }
  async function refresh() {
    const epoch = auth.current;
    if (refreshing.current === epoch) return;
    refreshing.current = epoch;
    try {
      const data = await api('state');
      if (auth.current !== epoch) return;
      setState(data); setConnected(true); setError('');
      if (data.role !== 'admin') { setSelected(data.role); setTab(current => ['node', 'history'].includes(current) ? current : 'node'); }
    } catch (e) { if (auth.current === epoch) setError(e.message); }
    finally { if (refreshing.current === epoch) refreshing.current = null; }
  }
  async function login() {
    const epoch = ++auth.current;
    setLoggingIn(true);
    setError('');
    sessionToken.current = '';
    try {
      const session = await api('session', { psbtLab });
      if (auth.current !== epoch) return;
      sessionToken.current = session.sessionToken;
      await refresh();
    } catch (e) { if (auth.current === epoch) { sessionToken.current = ''; setError(e.message); } }
    finally { if (auth.current === epoch) setLoggingIn(false); }
  }
  useEffect(() => { if (!connected) return; const epoch = auth.current; const timer = setInterval(() => { if (auth.current === epoch) refresh(); }, 3000); return () => clearInterval(timer); }, [connected, key, endpoint]);
  useEffect(() => { pageScroll.current?.scrollTo({ y: 0, animated: false }); }, [connected, tab]);
  useEffect(() => {
    if (!postsignJob) return;
    const record = state?.history?.find(item => item.id === postsignJob.id);
    if (!record || record.status === 'running') return;
    if (record.status === 'failed') setPostsignError(record.error || '실험 작업을 완료하지 못했습니다.');
    setPostsignJob(null);
  }, [state, postsignJob]);
  async function execute() {
    const epoch = auth.current;
    setSending(true);
    try { await api('actions', { ...pending, confirm: 'REGTEST' }); if (auth.current !== epoch) return; setPending(null); await refresh(); }
    catch (e) { if (auth.current === epoch) setError(e.message); }
    finally { if (auth.current === epoch) setSending(false); }
  }
  async function sendTransfer() {
    const epoch = auth.current;
    setSending(true);
    setError('');
    try {
      const destination = state?.recipientAddresses?.[to];
      if (!destination) throw new Error('수신 노드의 지갑 주소를 불러오지 못했습니다.');
      await api('actions', { action: 'send', node: selected, to: destination, amount: Number(amount), ...(psbtEnabled ? { intentId: intentId.trim() } : {}), confirm: 'REGTEST' });
      if (auth.current !== epoch) return;
      setIntentId('');
      await refresh();
    } catch (e) { if (auth.current === epoch) setError(e.message); }
    finally { if (auth.current === epoch) setSending(false); }
  }
  async function runPostsign(action) {
    if (!admin || psbtEnabled || busy) return;
    const epoch = auth.current;
    setPostsignSending(action);
    setPostsignError('');
    setError('');
    try {
      if (action !== 'postsign-prepare' && !state?.postsign?.id) throw new Error('원본 거래를 먼저 준비하세요.');
      if (action !== 'postsign-prepare' && state.postsign.expired) throw new Error('실험이 만료되었습니다. 원본 거래를 다시 준비하세요.');
      if (action === 'postsign-mutate' && state.postsign.stage !== 'prepared') throw new Error('원본 거래를 준비한 뒤 수신 주소를 변경하세요.');
      if (action === 'postsign-verify' && state.postsign.stage !== 'mutated') throw new Error('수신 주소를 변경한 뒤 검증 결과를 비교하세요.');
      const job = await api('actions', { action, ...(action === 'postsign-prepare' ? { amount: Number(postsignAmount) } : { experimentId: state.postsign.id }), confirm: 'REGTEST' });
      if (auth.current !== epoch) return;
      setPostsignJob({ id: job.id, action, traceId: job.traceId });
      await refresh();
    } catch (e) {
      if (auth.current === epoch) { setPostsignError(e.message); await refresh(); }
    } finally { if (auth.current === epoch) setPostsignSending(''); }
  }
  async function readPsbtSnapshot(traceId, recordId) {
    const epoch = auth.current;
    if (detailIdentity.current !== recordId) throw new Error('다른 기록이 선택되어 조회를 중단했습니다.');
    const result = await api(`psbt/${encodeURIComponent(traceId)}`);
    if (auth.current !== epoch || detailIdentity.current !== recordId) throw new Error('접속 정보나 선택한 기록이 바뀌어 조회를 중단했습니다.');
    return result;
  }
  const openDetail = record => { detailIdentity.current = record.id; setRawVisible(false); setDetail(record); };
  const closeDetail = () => { detailIdentity.current = null; setDetail(null); };
  const admin = state?.role === 'admin';
  const psbtEnabled = state?.psbtLab ?? psbtLab;
  const busy = !!state?.busy || sending || !!postsignSending || !!postsignJob;
  const node = state?.nodes.find(n => n.id === selected);
  const ask = (action, extra = {}) => { setError(''); setPending({ action, ...extra }); };
  const ready = state?.nodes.every(n => n.balance != null);
  const chooseNode = id => { setSelected(id); setTo(''); setTab('node'); };
  const transportRecord = state?.history?.find(record => record.kind === 'transport-compare');
  const pageTitle = { overview: '대시보드', node: '코인 보내기', admin: '관리자', experiments: '보안 실험', history: '거래내역 확인' }[tab];
  const pendingTitle = pending && (pending.action === 'experiment' ? names[pending.scenario] : names[pending.action]);
  const pendingText = !pending ? '' : pending.action === 'transport-compare' ? 'HTTP와 HTTPS에서 주소 변경과 인증서 검증 결과를 비교합니다. 실제 송금은 실행하지 않습니다.' : pending.action === 'psbt-mutation-test' ? '로컬에 보관된 A → B 송금 의도를 기준으로, Bitcoin Core가 C 주소를 담은 실제 PSBT를 생성합니다. PSBT 출력 검증이 이를 거부하는지 확인합니다. 서명, 거래 전파, 블록 생성은 하지 않습니다.' : pending.action === 'send' ? `노드 ${pending.node}에서 ${pending.to}로 ${pending.amount} BTC를 보냅니다. 수수료가 별도로 부과되며 블록은 자동 생성됩니다.` : pending.action === 'fund' ? `노드 ${pending.node}에 10 BTC를 추가합니다.` : pending.action === 'zero' ? `노드 ${pending.node}의 잔액을 0 BTC로 만듭니다.` : pending.action === 'reset' ? 'A, B, C의 블록, 지갑, 잔액, 피어 기록과 전체 거래내역을 삭제합니다.' : pending.action === 'bootstrap' ? '실습용 지갑을 준비합니다.' : pending.action === 'recover' ? '노드를 다시 연결하고 블록을 동기화합니다.' : state?.scenarios.find(item => item.id === pending.scenario)?.detail;
  const cardStyle = [s.card, s.stackCard, !wide && s.mobileCard];
  const logout = () => {
    auth.current++; detailIdentity.current = null; sessionToken.current = ''; setSending(false); setPostsignSending(''); setPostsignJob(null); setPostsignAmount('1'); setPostsignError(''); setConnected(false); setKey(''); setPsbtLab(false); setIntentId(''); setState(null); setTab('overview'); setFundTarget(''); setPending(null); setDetail(null); setRawVisible(false);
  };
  return <View style={s.root}><StatusBar barStyle="dark-content" /><ScrollView ref={pageScroll} style={s.pageScroll} contentContainerStyle={connected ? [s.page, !wide && s.mobilePage] : { flexGrow: 1 }} keyboardShouldPersistTaps="handled">
    {!connected ? <View style={s.loginOnly_loginWrap}>
      <View style={s.loginOnly_loginCard}>
        <Text style={s.loginOnly_brand}>BLOCKCHECK</Text>
        <Text style={s.loginOnly_loginTitle}>Regtest 실습 환경</Text>
        <Text style={s.loginOnly_body}>관리자 키 또는 노드 접속 키를 입력하세요.</Text>
        <Field style={s.loginOnly_input} accessibilityLabel="접속 키" editable={!loggingIn} value={key} onChangeText={setKey} placeholder="접속 키" secureTextEntry />
        <Pressable accessibilityRole="checkbox" accessibilityLabel="PSBT 실습" accessibilityState={{ checked: psbtLab, disabled: loggingIn }} disabled={loggingIn} style={s.loginOnly_checkboxRow} onPress={() => setPsbtLab(value => !value)}>
          <View style={[s.loginOnly_checkbox, psbtLab && s.loginOnly_checkboxChecked]}>{psbtLab && <Text style={s.loginOnly_checkboxMark}>✓</Text>}</View>
          <View style={s.loginOnly_flex}><Text style={s.loginOnly_label}>PSBT 실습</Text><Text style={s.loginOnly_caption}>신뢰된 송금 의도와 PSBT 출력을 서명 전에 검증합니다.</Text></View>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityState={{ disabled: loggingIn || !key.trim() }} disabled={loggingIn || !key.trim()} onPress={login} style={({ pressed }) => [s.loginOnly_button, (pressed || loggingIn || !key.trim()) && s.loginOnly_buttonDimmed]}><Text style={s.loginOnly_buttonText}>{loggingIn ? '접속 중…' : '로그인'}</Text></Pressable>
      </View>
    </View> : <>
      <View style={s.nav}>
        <ScrollView horizontal style={s.navScroll} showsHorizontalScrollIndicator={false} contentContainerStyle={s.navContent}>{(admin ? [['overview', '대시보드'], ['node', '코인 보내기'], ['admin', '관리자'], ['history', '거래내역 확인']] : [['node', '송금하기'], ['history', '거래내역']]).map(([id, title]) => <Pressable accessibilityRole="tab" accessibilityState={{ selected: tab === id }} key={id} onPress={() => setTab(id)} style={[s.navItem, tab === id && s.navActive]}><Text style={[s.navText, { color: tab === id ? palette.green : palette.muted }]}>{title}</Text></Pressable>)}</ScrollView>
        <View style={s.navLogout}><Button title="로그아웃" secondary compact onPress={logout} /></View>
      </View>
      <View style={s.screen}>
        <View style={[s.screenHeading, !wide && s.screenHeadingStacked]}>
          <Text style={s.heading}>{pageTitle}</Text>
          {state.busy && <Text accessibilityRole="status" style={[s.caption, s.screenStatus, !wide && s.screenStatusStacked]}>{names[state.busy.kind] || '작업'} 진행 중</Text>}
        </View>
        <View style={s.screenBody}>
      {!!state.busy?.traceId && <InfoRow label="실행 ID" value={state.busy.traceId} mono />}
      {tab === 'overview' && <>
        <View style={s.table}><View style={[s.tableHeading, !wide && s.mobileTableHeading]}><Text style={s.cardTitle}>노드 현황</Text></View>{state.nodes.map(n => <NodeSummary key={n.id} node={n} wide={wide} onPress={() => chooseNode(n.id)} />)}</View>
        <View style={cardStyle}><View style={[s.actionRow, !wide && s.column]}><Button title={ready ? '준비 상태 다시 확인' : '테스트 시작'} disabled={busy} onPress={() => ask('bootstrap')} style={!wide && s.fullWidth} />{ready && <Button title="코인 보내기" secondary onPress={() => chooseNode('A')} style={!wide && s.fullWidth} />}<Button title="전체 데이터 삭제" danger disabled={busy} onPress={() => ask('reset')} style={[s.deleteAction, !wide && s.fullWidth]} /></View></View>
      </>}
      {tab === 'node' && <>
        <View style={cardStyle}>
          {admin && <View style={s.fieldGroup}><Text style={s.label}>보내는 노드</Text><NodeSelector value={selected} onChange={chooseNode} /></View>}
          <View style={s.balanceStrip}><Text style={s.caption}>잔액</Text><Text style={s.balanceHeadline}>{money(node?.balance)}</Text></View>
          <View style={s.fieldGroup}><Text style={s.label}>수신자 지정</Text><NodeSelector choices={['A','B','C'].filter(n => n !== selected)} value={to} onChange={n => setTo(current => current === n ? '' : n)} /></View>
          {!!to && <AddressValue label="수신 지갑 주소" value={state?.recipientAddresses?.[to] || '불러오는 중'} />}
          <View style={[s.fieldGroup, s.amountField]}><Text style={s.label}>보낼 BTC</Text><Field accessibilityLabel="보낼 BTC" keyboardType="decimal-pad" value={amount} onChangeText={setAmount} /></View>
          {psbtEnabled && <View style={s.fieldGroup}>
            <Text style={s.label}>송금 검증 ID</Text>
            <Field accessibilityLabel="송금 검증 ID" value={intentId} onChangeText={setIntentId} placeholder="32자리 검증 ID" />
            {!!to && <View style={s.fieldGroup}><Text style={s.caption}>ID 발급 명령</Text><Text selectable style={[s.mono, s.codeBlock]}>{`node server/prepare-intent.mjs ${selected} ${to} ${amount}`}</Text></View>}
          </View>}
          <View style={s.fieldGroup}><Text style={s.caption}>수수료 1 sat/vB</Text>
          <Button title={sending ? '송금 요청 중…' : '송금하기'} disabled={busy || !node?.online || node?.balance == null || !to || !state?.recipientAddresses?.[to] || (psbtEnabled && !/^[a-f0-9]{32}$/.test(intentId.trim())) || to === selected || !(Number(amount) >= 0.00001 && Number(amount) <= 10)} onPress={sendTransfer} />
          </View>
        </View>
      </>}
      {tab === 'admin' && <>
        <View style={cardStyle}>
          <CardHeading title="잔액 관리" />
          <NodeSelector value={fundTarget} onChange={n => setFundTarget(current => current === n ? '' : n)} />
          <View style={s.inlineActions}><Button title="10 BTC 추가" disabled={busy || !fundTarget} onPress={() => ask('fund', { node: fundTarget })} style={s.equalAction} /><Button title="잔액 몰수" danger disabled={busy || !fundTarget} onPress={() => ask('zero', { node: fundTarget })} style={s.equalAction} /></View>
        </View>
        {admin && <View style={cardStyle}>
          <CardHeading title="HTTP/HTTPS 비교" description="프록시를 거친 요청의 주소 변경과 인증서 검사 결과를 비교합니다." />
          <Text style={s.caption}>실제 송금 없이 통신과 인증서만 검사합니다.</Text>
          {!state.transport?.enabled && <Text style={s.caption}>start-transport-lab.ps1과 start-transport-proxy.ps1을 먼저 실행하세요.</Text>}
          <Button title="비교 실행" disabled={busy || !ready || !state.transport?.enabled} onPress={() => ask('transport-compare')} />
          {!!transportRecord?.traceId && <InfoRow label="실행 ID" value={transportRecord.traceId} mono />}
          <TransportEvidence record={transportRecord} />
        </View>}
        {admin && psbtEnabled && <View style={cardStyle}>
          <CardHeading title="PSBT 출력 변조 검증" description="원래 의도는 B로 보관하고, Bitcoin Core가 C 주소를 담은 PSBT를 생성하도록 하여 서명 전에 출력 검증이 차단하는지 확인합니다." />
          <Text style={s.caption}>먼저 별도 PowerShell에서 아래 명령으로 A → B / 1 BTC의 신뢰된 송금 의도를 생성하세요.</Text>
          <Text selectable style={[s.mono, s.codeBlock]}>node server/prepare-intent.mjs A B 1</Text>
          <View style={s.fieldGroup}>
            <Text style={s.label}>송금 검증 ID</Text>
            <Field accessibilityLabel="PSBT 변조 검증 송금 의도 ID" value={intentId} onChangeText={setIntentId} placeholder="32자리 검증 ID" editable={!busy} />
          </View>
          <Button title="변조된 PSBT 생성 후 검증" disabled={busy || !ready || !/^[a-f0-9]{32}$/.test(intentId.trim())} onPress={() => ask('psbt-mutation-test', { intentId: intentId.trim() })} />
          <Text style={s.caption}>검증 성공 기준: 원래 의도는 B, 실제 PSBT 출력은 C, 결과 코드는 PSBT_OUTPUT_MISMATCH이며 서명·전파는 실행되지 않아야 합니다.</Text>
          {state.history?.filter(record => record.kind === 'psbt-mutation-test').slice(0, 1).map(record => <View key={record.id} style={s.section}><InfoRow label="최근 실행 ID" value={record.traceId} mono /><PsbtMutationEvidence record={record} /></View>)}
        </View>}
        {admin && !psbtEnabled && <View style={cardStyle}>
          <CardHeading title="서명 후 변조 검증" description="A → B 거래의 수신 주소를 C로 바꿔 기존 서명을 검사합니다." />
          <Text style={s.caption}>거래를 전송하거나 블록을 생성하지 않습니다.</Text>
          <View style={[s.fieldGroup, s.amountField]}><Text style={s.label}>실험 금액 (BTC)</Text><Field accessibilityLabel="서명 후 변조 검증 금액" keyboardType="decimal-pad" value={postsignAmount} onChangeText={setPostsignAmount} editable={!busy} /></View>
          {!ready && <Text style={s.caption}>지갑을 준비하고 노드 A에 테스트 코인을 추가하세요.</Text>}
          <View style={[s.stepActions, !wide && s.column]}>
            <Button title="원본 거래 준비" disabled={busy || !ready || !(Number(postsignAmount) >= 0.00001 && Number(postsignAmount) <= 10)} onPress={() => runPostsign('postsign-prepare')} style={wide ? s.equalAction : s.fullWidth} />
            <Button title="수신 주소 변경" secondary disabled={busy || state.postsign?.expired || state.postsign?.stage !== 'prepared'} onPress={() => runPostsign('postsign-mutate')} style={wide ? s.equalAction : s.fullWidth} />
            <Button title="검증 결과 비교" secondary disabled={busy || state.postsign?.expired || state.postsign?.stage !== 'mutated'} onPress={() => runPostsign('postsign-verify')} style={wide ? s.equalAction : s.fullWidth} />
          </View>
          {!!(postsignSending || postsignJob) && <Text accessibilityRole="status" style={s.caption}>{names[postsignSending || postsignJob.action]} 진행 중</Text>}
          {!!postsignJob?.traceId && <InfoRow label="실행 ID" value={postsignJob.traceId} mono />}
          {!!postsignError && <Text accessibilityRole="alert" style={s.errorText}>{postsignError}</Text>}
          {state.postsign ? <>
            <InfoRow label="진행 단계" value={state.postsign.expired ? '만료됨. 원본 거래를 다시 준비하세요.' : ({ prepared: '원본 준비 완료', mutated: '수신 주소 변경 완료', verified: '검증 완료' }[state.postsign.stage] || '확인 중')} />
            <PostsignEvidence draft={state.postsign} wide={wide} />
          </> : <Text style={s.caption}>원본 거래를 준비한 뒤 순서대로 실행하세요.</Text>}
        </View>}
      </>}
      {tab === 'experiments' && <>{!ready && <Text style={s.notice}>지갑과 테스트 코인을 먼저 준비하세요.</Text>}<View style={s.table}>{state.scenarios.map((scenario,i) => <View key={scenario.id} style={[s.experimentRow, !wide && s.column]}><Text style={s.listNumber}>{i+1}.</Text><View style={[s.experimentContent, !wide && s.fullWidth]}><View style={s.row}><Text style={s.subheading}>{scenario.title}</Text><Tag warning={scenario.level.includes('상')}>난이도 {scenario.level}</Tag></View><Text style={s.body}>{scenario.detail}</Text></View><Button title="실험하기" secondary disabled={busy || !ready} onPress={() => ask('experiment', { scenario: scenario.id })} /></View>)}</View><Text style={s.caption}>포크 실험 후에는 우세 체인으로 다시 연결합니다. 51% 실험은 공격 원리만 재현합니다.</Text></>}
      {tab === 'history' && <View style={s.table}>{!state.history.length && <View style={s.emptyHistory}><Text style={s.body}>거래내역이 없습니다.</Text></View>}{state.history.map(r => <Pressable accessibilityRole="button" accessibilityLabel={`${names[r.kind] || r.kind} 상세 보기`} key={r.id} onPress={() => openDetail(r)} style={[s.historyRow, !wide && s.mobileHistoryRow]}><View style={s.spread}><Text style={s.subheading}>{names[r.kind] || r.kind}</Text><Tag warning={r.status !== 'passed'}>{r.status === 'passed' ? '완료' : '실패'}</Tag></View><Text style={s.body}>{historySummary(r)}</Text><View style={s.spread}><Text style={s.caption}>{new Date(r.startedAt).toLocaleString('ko-KR')}</Text>{!!r.traceId && <Text selectable style={s.mono}>{r.traceId}</Text>}</View>{!!r.error && <Text style={s.errorText}>{r.error}</Text>}</Pressable>)}</View>}
        </View>
      </View>
      <Modal visible={!!detail} transparent animationType="fade" onRequestClose={closeDetail}><View style={s.overlay}><View style={s.dialog}>
        <View style={s.dialogHeader}><Text style={s.cardTitle}>{detail?.kind === 'send' ? '송금 기록' : '실행 기록'}</Text><Button title="닫기" secondary compact onPress={closeDetail} /></View>
        <ScrollView style={s.dialogScroll} contentContainerStyle={[s.dialogBody, !wide && s.mobileDialogBody]}>
          {!!detail?.traceId && <InfoRow label="실행 ID" value={detail.traceId} mono />}
          <TransferEvidence record={detail} /><TransportEvidence record={detail} /><PsbtMutationEvidence record={detail} />
          <PsbtSnapshot key={detail?.id || 'no-record'} record={detail} readSnapshot={readPsbtSnapshot} />
          {detail?.kind?.startsWith('postsign-') && <><CardHeading title="서명 후 변조 검증" description="거래를 전송하지 않고 서명만 검사합니다." /><PostsignEvidence draft={postsignRecordEvidence(detail)} />{!!detail.error && <Text style={s.errorText}>{detail.error}</Text>}</>}
          <View style={s.rawSection}><Pressable accessibilityRole="button" accessibilityState={{ expanded: rawVisible }} onPress={() => setRawVisible(value => !value)} style={s.textAction}><Text style={s.linkText}>{rawVisible ? '원본 기록 접기' : '원본 기록 보기'}</Text></Pressable>{rawVisible && <Text selectable style={[s.mono, s.codeBlock]}>{JSON.stringify(detail, null, 2)}</Text>}</View>
        </ScrollView>
      </View></View></Modal>
    </>}
    <Modal visible={!!pending} transparent animationType="fade" onRequestClose={() => { if (!sending) setPending(null); }}><View style={s.overlay}><View style={[s.dialog, s.confirmDialog]}>
      <View style={s.dialogHeader}><Text style={s.cardTitle}>{pendingTitle}</Text></View>
      <ScrollView style={s.dialogScroll} contentContainerStyle={[s.dialogBody, !wide && s.mobileDialogBody]} keyboardShouldPersistTaps="handled"><Text style={s.body}>{pendingText}</Text>{!!error && <Text accessibilityRole="alert" style={s.errorText}>{error}</Text>}</ScrollView>
      <View style={s.dialogFooter}><Button title="취소" secondary onPress={() => setPending(null)} disabled={sending} style={s.dialogAction} /><Button title={sending ? '요청 중…' : pending?.action === 'reset' ? '삭제하고 초기화' : '확인'} danger={pending?.action === 'reset'} onPress={execute} disabled={sending} style={s.dialogAction} /></View>
    </View></View></Modal>
    {!!error && !pending && <View accessibilityRole="alert" style={s.banner}><Text style={s.errorText}>{error}</Text></View>}
  </ScrollView></View>;
}
const s = StyleSheet.create({
  loginOnly_loginWrap: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 20 },
  loginOnly_loginCard: { width: '100%', maxWidth: 440, backgroundColor: palette.panel, borderRadius: 16, padding: 24, borderWidth: 1, borderColor: palette.border, gap: 14 },
  loginOnly_brand: { color: palette.green, fontSize: 14, fontWeight: '900', letterSpacing: 2 },
  loginOnly_loginTitle: { color: palette.text, fontSize: 24, fontWeight: '800' },
  loginOnly_body: { fontSize: 13, lineHeight: 20, color: palette.muted },
  loginOnly_input: { borderWidth: 1, borderColor: palette.border, borderRadius: 9, paddingHorizontal: 12, paddingVertical: 11, color: palette.text, backgroundColor: '#fff', fontSize: 14 },
  loginOnly_checkboxRow: { flexDirection: 'row', gap: 10, alignItems: 'center', paddingVertical: 6 },
  loginOnly_checkbox: { width: 20, height: 20, borderRadius: 4, borderWidth: 1, borderColor: palette.border, alignItems: 'center', justifyContent: 'center' },
  loginOnly_checkboxChecked: { backgroundColor: palette.green, borderColor: palette.green },
  loginOnly_checkboxMark: { color: '#fff', fontWeight: '900', fontSize: 13 },
  loginOnly_flex: { flex: 1 },
  loginOnly_label: { fontSize: 12, color: palette.muted, fontWeight: '700' },
  loginOnly_caption: { fontSize: 11, lineHeight: 17, color: palette.muted },
  loginOnly_button: { backgroundColor: palette.green, paddingHorizontal: 14, paddingVertical: 11, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  loginOnly_buttonText: { color: '#fff', fontSize: 12, fontWeight: '800' },
  loginOnly_buttonDimmed: { opacity: 0.45 },
  root: { flex: 1, backgroundColor: palette.bg },
  pageScroll: { flex: 1, width: '100%', ...(Platform.OS === 'web' ? { scrollbarGutter: 'stable' } : {}) },
  page: { paddingHorizontal: 32, paddingVertical: 24, maxWidth: 1120, width: '100%', alignSelf: 'center', alignItems: 'stretch', gap: 24 },
  mobilePage: { paddingHorizontal: 16, paddingVertical: 16 },
  screen: { width: '100%', minWidth: 0, gap: 20 },
  screenHeading: { minHeight: 32, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  screenHeadingStacked: { flexDirection: 'column', alignItems: 'flex-start' },
  screenStatus: { flexShrink: 1, minWidth: 0, textAlign: 'right' },
  screenStatusStacked: { textAlign: 'left' },
  screenBody: { width: '100%', minWidth: 0, gap: 20 },
  card: { backgroundColor: palette.panel, padding: 24, borderRadius: 8, borderWidth: 1, borderColor: palette.border, gap: 20, minWidth: 0 },
  stackCard: { width: '100%', alignSelf: 'stretch', flexGrow: 0, flexShrink: 0, flexBasis: 'auto' },
  mobileCard: { padding: 18 },
  loginCard: { maxWidth: 420, width: '100%', alignSelf: 'center', marginTop: 24 },
  cardHeading: { gap: 6, minWidth: 0 },
  heading: { color: palette.text, fontSize: 24, fontWeight: '600', lineHeight: 32 },
  cardTitle: { color: palette.text, fontSize: 17, fontWeight: '600', lineHeight: 25, flexShrink: 1 },
  subheading: { color: palette.text, fontSize: 15, fontWeight: '600', lineHeight: 23, flexShrink: 1 },
  body: { color: palette.muted, fontSize: 14, lineHeight: 22 },
  caption: { color: palette.muted, fontSize: 12, lineHeight: 19 },
  label: { color: palette.text, fontSize: 13, fontWeight: '500', lineHeight: 20 },
  mono: { fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace', color: '#526173', fontSize: 12, lineHeight: 20, minWidth: 0, ...(Platform.OS === 'web' ? { overflowWrap: 'anywhere' } : {}) },
  codeBlock: { backgroundColor: '#f5f7fa', borderWidth: 1, borderColor: '#e5e9ef', borderRadius: 5, padding: 12, width: '100%' },
  fieldGroup: { gap: 8, minWidth: 0 },
  amountField: { width: '100%', maxWidth: 360 },
  input: { borderWidth: 1, borderColor: '#c7d0dc', borderRadius: 5, backgroundColor: '#fff', color: palette.text, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16, minHeight: 46, minWidth: 0, width: '100%' },
  button: { backgroundColor: palette.green, paddingVertical: 12, paddingHorizontal: 16, borderWidth: 1, borderColor: 'transparent', borderRadius: 5, alignItems: 'center', justifyContent: 'center', minHeight: 46, minWidth: 0 },
  buttonText: { color: '#fff', fontWeight: '500', fontSize: 14, lineHeight: 20, textAlign: 'center', flexShrink: 1 },
  compactButton: { minHeight: 40, paddingVertical: 8, paddingHorizontal: 12 },
  buttonDimmed: { opacity: .45 },
  secondary: { backgroundColor: '#fff', borderColor: '#cbd4df' },
  danger: { backgroundColor: '#a33f3f' },
  tag: { color: '#42694e', fontSize: 12, lineHeight: 22, flexShrink: 0 },
  nodeChoices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  nodeChoice: { width: 76, minWidth: 0, paddingHorizontal: 10 },
  row: { flexDirection: 'row', gap: 12, flexWrap: 'wrap', alignItems: 'center' },
  actionRow: { flexDirection: 'row', gap: 12, alignItems: 'center', flexWrap: 'wrap' },
  inlineActions: { flexDirection: 'row', gap: 10, width: '100%', maxWidth: 360 },
  equalAction: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0 },
  stepActions: { flexDirection: 'row', gap: 10, width: '100%' },
  deleteAction: { marginLeft: 'auto' },
  fullWidth: { width: '100%' },
  column: { flexDirection: 'column', alignItems: 'stretch', width: '100%' },
  spread: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', minWidth: 0 },
  section: { gap: 10, minWidth: 0 },
  evidenceSection: { gap: 18, minWidth: 0, width: '100%' },
  infoGroup: { gap: 12, paddingVertical: 14, borderTopWidth: 1, borderBottomWidth: 1, borderColor: '#e8ecf1' },
  infoRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, minWidth: 0 },
  infoLabel: { color: palette.muted, fontSize: 13, lineHeight: 22, width: 104, flexShrink: 0 },
  infoValue: { color: palette.text, fontSize: 14, lineHeight: 22, flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0, textAlign: 'right' },
  balanceStrip: { gap: 4, paddingVertical: 14, borderTopWidth: 1, borderBottomWidth: 1, borderColor: '#e8ecf1' },
  balanceHeadline: { color: palette.text, fontSize: 24, lineHeight: 34, fontWeight: '600', fontVariant: ['tabular-nums'] },
  balanceGroup: { gap: 10, paddingVertical: 14, borderTopWidth: 1, borderColor: '#e8ecf1' },
  balanceColumns: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  balanceColumn: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 72, gap: 4 },
  balanceValue: { color: palette.text, fontSize: 13, lineHeight: 21, fontVariant: ['tabular-nums'], ...(Platform.OS === 'web' ? { overflowWrap: 'anywhere' } : {}) },
  notice: { color: palette.text, fontSize: 14, lineHeight: 22, padding: 14, borderRadius: 5, backgroundColor: '#f0f4f8' },
  errorText: { color: palette.orange, fontSize: 13, lineHeight: 21, ...(Platform.OS === 'web' ? { overflowWrap: 'anywhere' } : {}) },
  banner: { padding: 16, backgroundColor: '#fff8f0', borderColor: '#ead8c5', borderWidth: 1, borderRadius: 6 },
  nav: { flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1, borderColor: palette.border, gap: 12, minWidth: 0 },
  navScroll: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0 },
  navContent: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  navLogout: { flexShrink: 0, justifyContent: 'center', alignSelf: 'stretch' },
  navItem: { paddingHorizontal: 12, height: 48, justifyContent: 'center', flexShrink: 0, borderBottomWidth: 2, borderBottomColor: 'transparent' },
  navText: { fontSize: 14, fontWeight: '500', lineHeight: 20 },
  navActive: { borderBottomColor: palette.green },
  table: { backgroundColor: '#fff', borderWidth: 1, borderColor: palette.border, borderRadius: 8, overflow: 'hidden', minWidth: 0 },
  tableHeading: { paddingHorizontal: 24, paddingVertical: 18, backgroundColor: '#fafbfc' },
  mobileTableHeading: { paddingHorizontal: 18 },
  nodeRow: { borderTopWidth: 1, borderColor: '#e8ecf1', padding: 24, flexDirection: 'row', alignItems: 'center', gap: 24, minWidth: 0 },
  nodeRowStacked: { padding: 18, flexDirection: 'column', alignItems: 'stretch', gap: 16 },
  nodeIdentity: { width: 180, gap: 6, flexShrink: 0, alignItems: 'flex-start' },
  nodeIdentityStacked: { width: '100%', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  nodeMetrics: { flexDirection: 'row', flexGrow: 1, flexShrink: 1, flexBasis: 0, gap: 12, minWidth: 0 },
  nodeMetricsStacked: { width: '100%', flexGrow: 0, flexShrink: 0, flexBasis: 'auto' },
  nodeMetric: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0, gap: 4 },
  metricValue: { color: palette.text, fontSize: 18, lineHeight: 26, fontWeight: '500', fontVariant: ['tabular-nums'] },
  nodeBalance: { width: 188, gap: 6, alignItems: 'flex-end', flexShrink: 0 },
  nodeBalanceStacked: { width: '100%', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderTopWidth: 1, borderColor: '#e8ecf1', paddingTop: 12, gap: 12 },
  balanceSmall: { color: palette.text, fontSize: 15, lineHeight: 24, fontWeight: '500', flexShrink: 1, textAlign: 'right', fontVariant: ['tabular-nums'] },
  emptyHistory: { padding: 24 },
  historyRow: { borderTopWidth: 1, borderColor: '#e8ecf1', padding: 24, gap: 10, minWidth: 0 },
  mobileHistoryRow: { padding: 18 },
  postsignComparison: { flexDirection: 'row', alignItems: 'stretch', gap: 14, width: '100%' },
  postsignTransaction: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0, padding: 16, gap: 14, borderWidth: 1, borderColor: palette.border, borderRadius: 6, backgroundColor: '#fafbfc' },
  postsignTransactionStacked: { flexGrow: 0, flexShrink: 0, flexBasis: 'auto', width: '100%' },
  transportCase: { padding: 16, borderWidth: 1, borderColor: palette.border, borderRadius: 6, gap: 14, minWidth: 0 },
  overlay: { flex: 1, backgroundColor: '#18212d66', alignItems: 'center', justifyContent: 'center', padding: 16 },
  dialog: { width: '100%', maxWidth: 760, maxHeight: '88%', backgroundColor: palette.panel, borderRadius: 8, borderWidth: 1, borderColor: palette.border, overflow: 'hidden', flexShrink: 1 },
  confirmDialog: { maxWidth: 520 },
  dialogHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingHorizontal: 20, paddingVertical: 14, borderBottomWidth: 1, borderColor: '#e8ecf1', flexShrink: 0 },
  dialogScroll: { flexGrow: 0, flexShrink: 1, flexBasis: 'auto' },
  dialogBody: { padding: 24, gap: 20, flexGrow: 0 },
  mobileDialogBody: { padding: 18 },
  dialogFooter: { flexDirection: 'row', gap: 12, padding: 16, borderTopWidth: 1, borderColor: '#e8ecf1', flexShrink: 0 },
  dialogAction: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0 },
  rawSection: { borderTopWidth: 1, borderColor: '#e8ecf1', paddingTop: 12, gap: 10 },
  textAction: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  linkText: { color: palette.green, fontSize: 13, fontWeight: '500', lineHeight: 20 },
  checkboxRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, alignSelf: 'flex-start' },
  checkbox: { width: 20, height: 20, borderWidth: 1, borderColor: '#8b939d', borderRadius: 4, alignItems: 'center', justifyContent: 'center' },
  checkboxChecked: { backgroundColor: palette.green, borderColor: palette.green },
  checkboxMark: { color: '#fff', fontSize: 15, fontWeight: '600', lineHeight: 18 },
  checkboxLabel: { color: palette.text, fontSize: 14, lineHeight: 22 },
  experimentRow: { padding: 20, borderTopWidth: 1, borderColor: '#e8ecf1', flexDirection: 'row', gap: 16, alignItems: 'center' },
  experimentContent: { flexGrow: 1, flexShrink: 1, flexBasis: 'auto', minWidth: 0, gap: 8 },
  listNumber: { color: '#929ca7', fontSize: 13, width: 22 }
});
