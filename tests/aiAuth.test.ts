import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPair, SignJWT, createLocalJWKSet, exportJWK } from 'jose';
import { verifyRequestUser } from '../api/_auth';

const PROJECT = 'gen-lang-client-0625605176';

async function setup() {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256' };
  const keys = createLocalJWKSet({ keys: [jwk] });
  const sign = (claims: Record<string, unknown>, opts: { iss?: string; aud?: string; exp?: string } = {}) =>
    new SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
      .setIssuer(opts.iss ?? `https://securetoken.google.com/${PROJECT}`)
      .setAudience(opts.aud ?? PROJECT)
      .setSubject('uid_test')
      .setIssuedAt()
      .setExpirationTime(opts.exp ?? '1h')
      .sign(privateKey);
  return { keys, sign };
}
const req = (token?: string) => ({ headers: token ? { authorization: `Bearer ${token}` } : {} });

test('API AI: không có mã đăng nhập → 401', async () => {
  const { keys } = await setup();
  const r = await verifyRequestUser(req(), keys);
  assert.equal(r.ok, false);
  assert.equal(!r.ok && r.status, 401);
});

test('API AI: mã giả / sai dự án / hết hạn → từ chối', async () => {
  const { keys, sign } = await setup();
  assert.equal((await verifyRequestUser(req('abc.def.ghi'), keys)).ok, false);
  const other = await sign({ email: 'a@x.com', email_verified: true }, { aud: 'du-an-khac', iss: 'https://securetoken.google.com/du-an-khac' });
  assert.equal((await verifyRequestUser(req(other), keys)).ok, false);
  const expired = await sign({ email: 'a@x.com', email_verified: true }, { exp: '-1m' });
  assert.equal((await verifyRequestUser(req(expired), keys)).ok, false);
});

test('API AI: mã hợp lệ → cho qua; ALLOWED_EMAILS giới hạn đúng người', async () => {
  const { keys, sign } = await setup();
  const t = await sign({ email: 'A@x.com', email_verified: true });
  delete process.env.ALLOWED_EMAILS;
  const ok = await verifyRequestUser(req(t), keys);
  assert.equal(ok.ok, true);
  process.env.ALLOWED_EMAILS = 'b@x.com, a@x.com';
  assert.equal((await verifyRequestUser(req(t), keys)).ok, true);
  process.env.ALLOWED_EMAILS = 'b@x.com';
  const no = await verifyRequestUser(req(t), keys);
  assert.equal(no.ok, false);
  assert.equal(!no.ok && no.status, 403);
  delete process.env.ALLOWED_EMAILS;
  const unverified = await sign({ email: 'a@x.com', email_verified: false });
  assert.equal((await verifyRequestUser(req(unverified), keys)).ok, false);
});
