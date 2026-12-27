import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getTradeOutcomeSoundPattern,
  getTradeSoundPattern,
  playTradeOutcomeSound,
  playTradeSound,
  resolveBatchTradeOutcomeSound,
} from './sound';

test('getTradeSoundPattern returns smooth pure-sine, louder ascending UP and descending DOWN chimes', () => {
  const upNotes = getTradeSoundPattern('UP');
  const downNotes = getTradeSoundPattern('DOWN');
  assert.equal(upNotes.length, 3);
  assert.equal(downNotes.length, 3);

  // Zero harsh sawtooth waveforms; all silky sine chimes
  assert.ok(upNotes.every((n) => n.type === 'sine'));
  assert.ok(downNotes.every((n) => n.type === 'sine'));

  // Clearly audible volume (much louder than original 0.11-0.13)
  assert.ok(Math.max(...upNotes.map((n) => n.peakGain)) >= 0.28);
  assert.ok(Math.max(...downNotes.map((n) => n.peakGain)) >= 0.28);

  // Distinct pitch directions
  assert.ok(upNotes[1].frequency > upNotes[0].frequency);
  assert.ok(downNotes[1].frequency < downNotes[0].frequency);
  assert.notEqual(upNotes[1].frequency, downNotes[1].frequency);
});

test('getTradeOutcomeSoundPattern returns pleasant pure-sine WIN, LOSS, and DRAW chimes', () => {
  const win = getTradeOutcomeSoundPattern('WIN');
  const loss = getTradeOutcomeSoundPattern('LOSS');
  const draw = getTradeOutcomeSoundPattern('DRAW');

  assert.ok(win.every((n) => n.type === 'sine'));
  assert.ok(loss.every((n) => n.type === 'sine'));
  assert.ok(draw.every((n) => n.type === 'sine'));

  assert.ok(win.length >= 5);
  assert.ok(win[4].frequency > win[0].frequency); // sparkling ascending fanfare
  assert.ok(Math.max(...win.map((n) => n.peakGain)) >= 0.3);

  assert.ok(loss.length >= 2);
  assert.ok(loss[1].frequency < loss[0].frequency); // gentle descending drop
  assert.ok(Math.max(...loss.map((n) => n.peakGain)) >= 0.25);

  assert.equal(draw.length, 2);
  assert.equal(draw[0].frequency, draw[1].frequency);
});

test('resolveBatchTradeOutcomeSound chooses the right sound for single and burst settlements', () => {
  assert.equal(resolveBatchTradeOutcomeSound([]), null);
  assert.equal(resolveBatchTradeOutcomeSound([{ outcome: 'WON', profitLoss: 46 }]), 'WIN');
  assert.equal(resolveBatchTradeOutcomeSound([{ outcome: 'LOST', profitLoss: -50 }]), 'LOSS');
  assert.equal(resolveBatchTradeOutcomeSound([{ outcome: 'TIE', profitLoss: 0 }]), 'DRAW');
  assert.equal(
    resolveBatchTradeOutcomeSound([
      { outcome: 'WON', profitLoss: 46 },
      { outcome: 'WON', profitLoss: 46 },
      { outcome: 'LOST', profitLoss: -50 },
    ]),
    'WIN'
  );
  assert.equal(
    resolveBatchTradeOutcomeSound([
      { outcome: 'WON', profitLoss: 46 },
      { outcome: 'LOST', profitLoss: -100 },
    ]),
    'LOSS'
  );
  assert.equal(
    resolveBatchTradeOutcomeSound([
      { outcome: 'WON', profitLoss: 50 },
      { outcome: 'LOST', profitLoss: -50 },
    ]),
    'DRAW'
  );
});

test('playTradeSound and playTradeOutcomeSound safely return false in non-browser environment', () => {
  assert.equal(playTradeSound('UP'), false);
  assert.equal(playTradeSound('DOWN'), false);
  assert.equal(playTradeOutcomeSound('WIN'), false);
  assert.equal(playTradeOutcomeSound('LOSS'), false);
  assert.equal(playTradeOutcomeSound('DRAW'), false);
});
