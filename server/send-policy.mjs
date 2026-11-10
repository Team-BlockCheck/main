import { checkIntent, verifyPsbt } from './intent.mjs';

// The mode is chosen at server startup, never by an intercepted HTTP request.
export function readSendMode(value = 'protected') {
  if (!['protected', 'vulnerable'].includes(value)) throw new Error('LAB_SEND_MODE must be protected or vulnerable');
  return value;
}

export function inspectBeforeSigning(mode, stage, original, actual, log) {
  readSendMode(mode);
  const check = stage === 'intent' ? () => {
    checkIntent(original, actual);
    return { recipient: actual.to, amount: actual.amount };
  } : stage === 'psbt' ? () => verifyPsbt(actual.decoded, original, actual.changePosition) : null;
  if (!check) throw new Error('Unknown verification stage');
  try {
    const result = check();
    log(`${stage}-check`, { matched: true, enforced: mode === 'protected', ...result });
    return { matched: true, ...result };
  } catch (error) {
    const mismatch = ['INTENT_MISMATCH', 'PSBT_OUTPUT_MISMATCH'].includes(error.code);
    log(`${stage}-check`, { matched: mismatch ? false : null, outcome: mismatch ? 'mismatch' : 'error', enforced: mode === 'protected' || !mismatch, code:error.code || 'CHECK_ERROR', reason:error.message });
    // Comparison mode bypasses only an understood mismatch, never an unreadable PSBT.
    if (mode === 'protected' || !mismatch) throw error;
    return { matched: false, reason: error.message };
  }
}
