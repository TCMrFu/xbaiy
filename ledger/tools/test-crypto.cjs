// Run: node tools/test-crypto.cjs
// Verifies the backup envelope roundtrips and that a wrong password is rejected.
const assert = require('assert');
const crypto = require('crypto');
const BackupCrypto = require('../backup-crypto.js');

(async () => {
  const sample = JSON.stringify({
    v: 1,
    identities: [{ id: 'i1', type: 'email', value: 'main@example.com', label: '主力', order: 0 }],
    accounts: [{ id: 'a1', name: 'GitHub', handle: 'octocat', identityIds: ['i1'], category: '开发' }],
    deleted: {}
  });
  const pass = 'correct horse battery staple';

  // Fast iterations for the test; production uses 310000.
  const envelope = await BackupCrypto.encrypt(sample, pass, 1000);
  const obj = JSON.parse(envelope);
  assert.strictEqual(obj.ledgerEncrypted, 1);
  assert.strictEqual(obj.app, 'ledger');
  assert.strictEqual(obj.kdf, 'PBKDF2-SHA256');
  assert.strictEqual(obj.iter, 1000);
  assert.strictEqual(Buffer.from(obj.salt, 'base64').length, 16);
  assert.strictEqual(Buffer.from(obj.iv, 'base64').length, 12);
  assert.strictEqual(Buffer.from(obj.ct, 'base64').length - 16, Buffer.byteLength(sample));
  assert.strictEqual(BackupCrypto.isEnvelope(obj), true);
  assert.strictEqual(BackupCrypto.isEnvelope(JSON.parse(sample)), false);

  assert.strictEqual(await BackupCrypto.decrypt(envelope, pass), sample);
  await assert.rejects(() => BackupCrypto.decrypt(envelope, 'wrong password'), /password/);
  await assert.rejects(() => BackupCrypto.decrypt('{}', pass), /format/);

  // Envelope must not contain any exported key material.
  assert.strictEqual(Object.keys(obj).sort().join(','), ['app', 'ct', 'iter', 'iv', 'kdf', 'ledgerEncrypted', 'salt'].sort().join(','));

  // Cross-check the KDF against Node's independent PBKDF2 implementation:
  // derive the key ourselves and use it to open the envelope produced by BackupCrypto.
  const salt = Buffer.from(obj.salt, 'base64');
  const raw = crypto.pbkdf2Sync(pass, salt, obj.iter, 32, 'sha256');
  const key = await crypto.webcrypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['decrypt']);
  const plain = await crypto.webcrypto.subtle.decrypt(
    { name: 'AES-GCM', iv: Buffer.from(obj.iv, 'base64') }, key, Buffer.from(obj.ct, 'base64')
  );
  assert.strictEqual(Buffer.from(plain).toString('utf8'), sample);

  console.log('backup-crypto: all checks passed');
})().catch(e => { console.error(e); process.exit(1); });
