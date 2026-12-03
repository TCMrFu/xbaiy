// Run: node tools/test-sync.cjs
const assert = require('assert');
const S = require('../sync.js');

// 1. Higher logical clock wins regardless of wall-clock timestamps.
{
  const a = { v: 1, clock: 5, identities: [{ id: 'i1', value: 'old@example.com', clock: 2, updatedAt: 9999999999999 }], accounts: [], deleted: {} };
  const b = { v: 1, clock: 9, identities: [{ id: 'i1', value: 'new@example.com', clock: 4, updatedAt: 1 }], accounts: [], deleted: {} };
  const m = S.merge(a, b);
  assert.strictEqual(m.identities[0].value, 'new@example.com');
  assert.strictEqual(m.clock, 9);
}

// 2. Equal clocks converge to the same result regardless of argument order.
{
  const a = { identities: [{ id: 'i1', value: 'aaa', clock: 3 }], accounts: [], deleted: {}, clock: 3 };
  const b = { identities: [{ id: 'i1', value: 'bbb', clock: 3 }], accounts: [], deleted: {}, clock: 3 };
  assert.strictEqual(JSON.stringify(S.merge(a, b)), JSON.stringify(S.merge(b, a)));
}

// 3. Tombstone hides a record on both sides; older record does not resurrect.
{
  const a = { identities: [{ id: 'i1', value: 'gone', clock: 2 }], accounts: [], deleted: {}, clock: 2 };
  const b = { identities: [{ id: 'i1', value: 'gone', clock: 2 }], accounts: [], deleted: { i1: 5 }, clock: 5 };
  const m = S.merge(a, b);
  assert.strictEqual(m.identities.length, 0);
  assert.strictEqual(m.deleted.i1, 5);
}

// 4. No 90-day tombstone purge: an old tombstone still wins.
{
  const oldMs = Date.now() - 200 * 86400000;
  const a = { identities: [{ id: 'i1', value: 'alive', clock: 1 }], accounts: [], deleted: { i1: 2 }, clock: 2 };
  const b = { identities: [], accounts: [], deleted: { i1: 2 }, clock: 2, at: oldMs };
  assert.strictEqual(S.merge(a, b).identities.length, 0);
}

// 5. Links to deleted identities are dropped.
{
  const a = {
    identities: [{ id: 'i2', value: 'kept', clock: 3 }],
    accounts: [{ id: 'a1', identityIds: ['i1', 'i2'], clock: 3 }],
    deleted: { i1: 4 }, clock: 4
  };
  const m = S.merge(a, S.emptyState());
  assert.deepStrictEqual(m.accounts[0].identityIds, ['i2']);
}

// 6. Envelope roundtrip and wrong password.
(async () => {
  const salt = Uint8Array.from('00112233445566778899aabbccddeeff'.match(/../g), x => parseInt(x, 16));
  const key = await S.derive('pass', salt);
  const state = { v: 1, clock: 7, identities: [], accounts: [], deleted: {} };
  const box = await S.seal(state, key, '00112233445566778899aabbccddeeff');
  assert.deepStrictEqual(await S.open(box, key), state);
  const bad = await S.derive('wrong', salt);
  await assert.rejects(() => S.open(box, bad));
  console.log('sync: all checks passed');
})().catch(e => { console.error(e); process.exit(1); });
