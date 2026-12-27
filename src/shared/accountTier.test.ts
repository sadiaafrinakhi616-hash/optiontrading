import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ACCOUNT_TIERS,
  getAccountTierByLiveBalance,
  getAccountTierProgress,
} from './accountTier';

test('getAccountTierByLiveBalance resolves STANDARD, PRO, and VIP accurately', () => {
  assert.equal(ACCOUNT_TIERS.length, 3);
  assert.equal(getAccountTierByLiveBalance(-100).id, 'STANDARD');
  assert.equal(getAccountTierByLiveBalance(Number.NaN).id, 'STANDARD');
  assert.equal(getAccountTierByLiveBalance(0).id, 'STANDARD');
  assert.equal(getAccountTierByLiveBalance(4999.99).id, 'STANDARD');

  assert.equal(getAccountTierByLiveBalance(5000).id, 'PRO');
  assert.equal(getAccountTierByLiveBalance(7450.5).id, 'PRO');
  assert.equal(getAccountTierByLiveBalance(9999.99).id, 'PRO');

  assert.equal(getAccountTierByLiveBalance(10000).id, 'VIP');
  assert.equal(getAccountTierByLiveBalance(63484.76).id, 'VIP');
});

test('getAccountTierProgress computes remaining amount and progress percentage', () => {
  const std = getAccountTierProgress(2500);
  assert.equal(std.currentTier.id, 'STANDARD');
  assert.equal(std.nextTier?.id, 'PRO');
  assert.equal(std.remainingToNext, 2500);
  assert.equal(std.progressPercent, 50);

  const pro = getAccountTierProgress(7500);
  assert.equal(pro.currentTier.id, 'PRO');
  assert.equal(pro.nextTier?.id, 'VIP');
  assert.equal(pro.remainingToNext, 2500);
  assert.equal(pro.progressPercent, 50);

  const vip = getAccountTierProgress(15000);
  assert.equal(vip.currentTier.id, 'VIP');
  assert.equal(vip.nextTier, null);
  assert.equal(vip.remainingToNext, 0);
  assert.equal(vip.progressPercent, 100);
});
