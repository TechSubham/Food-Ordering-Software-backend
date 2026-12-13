const { createHmac, randomUUID, timingSafeEqual } = require('node:crypto');

function signature(payload, key) {
  return createHmac('sha256', key).update('easyeats-assistant-approval:').update(payload).digest();
}

function createApproval(uid, action, key) {
  const payload = Buffer.from(JSON.stringify({
    uid, action, id: randomUUID(), expires: Date.now() + 10 * 60 * 1000,
  })).toString('base64url');
  return `${payload}.${signature(payload, key).toString('base64url')}`;
}

function readApproval(token, uid, key) {
  if (typeof token !== 'string' || token.length > 60_000) return null;
  const [payload, encodedSignature, extra] = token.split('.');
  if (!payload || !encodedSignature || extra !== undefined) return null;
  const expected = signature(payload, key);
  const actual = Buffer.from(encodedSignature, 'base64url');
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;

  const approval = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  return approval.uid === uid && approval.expires > Date.now() ? approval : null;
}

module.exports = { createApproval, readApproval };
