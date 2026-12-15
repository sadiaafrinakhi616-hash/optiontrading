import assert from 'node:assert/strict';
import test from 'node:test';
import { mergeTraderFromCloudEmail } from './adminSharedStore';
import type { AdminTraderSummary } from '../shared/auth';

const baseTrader: AdminTraderSummary = {
  id: 'usr-1',
  fullName: 'Shifat Trader',
  email: 'trader@example.com',
  country: 'BD',
  phone: '',
  dateOfBirth: '',
  createdAt: 1700000000000,
  activeMode: 'LIVE',
  demoBalance: 10000,
  liveBalance: 500,
  totalTradesCount: 1,
  liveTradesCount: 1,
  kycStatus: 'VERIFIED',
  kycSubmission: null,
};

test('mergeTraderFromCloudEmail preserves deposited liveBalance against untouched $0 cloud docs', () => {
  const untouched: AdminTraderSummary = {
    ...baseTrader,
    liveBalance: 250,
    liveTradesCount: 0,
    totalTradesCount: 0,
  };
  const merged = mergeTraderFromCloudEmail([untouched], [
    {
      id: 'usr-1',
      email: 'trader@example.com',
      liveBalance: 0,
    },
  ]);
  assert.equal(merged[0]?.liveBalance, 250);
});

test('mergeTraderFromCloudEmail updates liveBalance immediately on WIN, LOSS, and zero-balance LOSS', () => {
  const afterWin = mergeTraderFromCloudEmail([baseTrader], [
    {
      id: 'usr-1',
      email: 'trader@example.com',
      liveBalance: 592,
      liveTradesCount: 2,
      totalTradesCount: 2,
    },
  ]);
  assert.equal(afterWin[0]?.liveBalance, 592);
  assert.equal(afterWin[0]?.liveTradesCount, 2);

  const afterFullLoss = mergeTraderFromCloudEmail(afterWin, [
    {
      id: 'usr-1',
      email: 'trader@example.com',
      liveBalance: 0,
      liveTradesCount: 3,
      totalTradesCount: 3,
    },
  ]);
  assert.equal(afterFullLoss[0]?.liveBalance, 0);
  assert.equal(afterFullLoss[0]?.liveTradesCount, 3);
});

test('mergeTraderFromCloudEmail ignores stale snapshot with strictly fewer liveTradesCount', () => {
  const settled = mergeTraderFromCloudEmail([baseTrader], [
    {
      id: 'usr-1',
      email: 'trader@example.com',
      liveBalance: 684,
      liveTradesCount: 3,
      totalTradesCount: 3,
    },
  ]);
  const afterStaleServer = mergeTraderFromCloudEmail(settled, [
    {
      id: 'usr-1',
      email: 'trader@example.com',
      liveBalance: 500,
      liveTradesCount: 1,
      totalTradesCount: 1,
    },
  ]);
  assert.equal(afterStaleServer[0]?.liveBalance, 684);
  assert.equal(afterStaleServer[0]?.liveTradesCount, 3);
});
