import type {
  ActiveTrade,
  ClosedTrade,
  LeaderboardEntry,
  TradeDirection,
  TradeOutcome,
} from './trading.ts';

export type QuotexTradeDirection = 'BUY' | 'SELL';
export type QuotexTradeResult = 'WIN' | 'LOSS' | 'DRAW';

export interface QuotexUserDoc {
  uid: string;
  email?: string;
  emailVerified?: boolean;
  displayName: string;
  country: string;
  balance: number;
  totalProfit: number;
  totalTurnover: number;
  wins: number;
  losses: number;
  openedTradeIdsCount?: number;
  committedOpenTradeIds?: readonly string[];
  hasLegacySeedApplied?: boolean;
  isPublicLeaderboard: true;
  createdAtMs?: number;
  updatedAtMs?: number;
}

export interface QuotexTradeDoc {
  id: string;
  uid: string;
  symbol?: string;
  pair: string;
  direction: QuotexTradeDirection;
  amount: number;
  payoutPercent: number;
  entryPrice: number;
  exitPrice: number;
  result: QuotexTradeResult;
  pnl: number;
  balanceAfter: number;
  openedAt?: number;
  expiresAt?: number;
  settledAt?: number;
  createdAtMs: number;
}

export interface DailyBalanceDoc {
  dateKey: string;
  openingBalance: number;
  closingBalance: number;
  netPnl: number;
  tradesCount: number;
  createdAtMs?: number;
  updatedAtMs?: number;
}

export function roundUsd(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100) / 100;
}

/**
 * Returns the canonical UTC date key YYYY-MM-DD for Quotex daily balance tracking.
 */
export function getUtcDateKey(timestampMs: number = Date.now()): string {
  const safeMs = Number.isFinite(timestampMs) && timestampMs > 0 ? timestampMs : Date.now();
  const d = new Date(safeMs);
  const year = d.getUTCFullYear();
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function toQuotexDirection(direction: TradeDirection | QuotexTradeDirection): QuotexTradeDirection {
  return direction === 'DOWN' || direction === 'SELL' ? 'SELL' : 'BUY';
}

export function toUiDirection(direction: TradeDirection | QuotexTradeDirection): TradeDirection {
  return direction === 'SELL' || direction === 'DOWN' ? 'DOWN' : 'UP';
}

export function toUiOutcome(result: QuotexTradeResult): TradeOutcome {
  if (result === 'WIN') return 'WON';
  if (result === 'LOSS') return 'LOST';
  return 'TIE';
}

export function calculateTradeSettlement(params: {
  direction: TradeDirection | QuotexTradeDirection;
  amount: number;
  payoutPercent: number;
  entryPrice: number;
  exitPrice: number;
}): { result: QuotexTradeResult; pnl: number } {
  const safeAmount = roundUsd(Math.max(0, Number(params.amount) || 0));
  const safePayout = Number.isFinite(params.payoutPercent) && params.payoutPercent > 0
    ? params.payoutPercent
    : 85;
  const entry = Number(params.entryPrice);
  const exit = Number(params.exitPrice);

  if (!Number.isFinite(entry) || !Number.isFinite(exit) || exit === entry) {
    return { result: 'DRAW', pnl: 0 };
  }

  const isBuy = toQuotexDirection(params.direction) === 'BUY';
  const won = isBuy ? exit > entry : exit < entry;
  if (won) {
    const winPnl = roundUsd(safeAmount * (safePayout / 100));
    return { result: 'WIN', pnl: winPnl };
  }
  return { result: 'LOSS', pnl: -safeAmount };
}

export interface AtomicTradeComputationInput {
  uid: string;
  tradeId: string;
  email?: string;
  emailVerified?: boolean;
  displayName: string;
  country?: string;
  symbol?: string;
  pair: string;
  direction: TradeDirection | QuotexTradeDirection;
  amount: number;
  payoutPercent: number;
  entryPrice: number;
  exitPrice: number;
  openedAt?: number;
  expiresAt?: number;
  settledAtMs?: number;
  seedInitialBalance?: number;
  stakeAlreadyDeducted?: boolean;
  otherOpenDeductedStakes?: number;
  existingUser: Pick<
    QuotexUserDoc,
    'balance' | 'totalProfit' | 'totalTurnover' | 'wins' | 'losses' | 'displayName' | 'country' | 'email' | 'emailVerified'
  > | null;
  existingDailyBalance: Pick<
    DailyBalanceDoc,
    'dateKey' | 'openingBalance' | 'closingBalance' | 'netPnl' | 'tradesCount'
  > | null;
}

export interface AtomicTradeComputationOutput {
  dateKey: string;
  result: QuotexTradeResult;
  pnl: number;
  newBalance: number;
  nextUser: Omit<QuotexUserDoc, 'createdAtMs' | 'updatedAtMs'>;
  nextTrade: QuotexTradeDoc;
  nextDailyBalance: Omit<DailyBalanceDoc, 'createdAtMs' | 'updatedAtMs'>;
}

/**
 * Pure Quotex atomic settlement state transition.
 * Guarantees:
 * - Balance updates strictly from existing authoritative balance + exact settlement payout
 * - When `stakeAlreadyDeducted` is true (stake was deducted from balance on trade open):
 *   - LOSS keeps balance unchanged (stake stays deducted -> +0 returned)
 *   - WIN credits stake + profit (`amount + pnl`)
 *   - DRAW refunds stake (`amount`)
 * - Daily openingBalance is locked on the first trade of that UTC date and never overwritten
 * - Only the trade's UTC YYYY-MM-DD document is created/updated
 */
export function computeAtomicQuotexSettlement(
  input: AtomicTradeComputationInput
): AtomicTradeComputationOutput {
  const settledAtMs =
    typeof input.settledAtMs === 'number' && Number.isFinite(input.settledAtMs) && input.settledAtMs > 0
      ? Math.floor(input.settledAtMs)
      : Date.now();
  const dateKey = getUtcDateKey(settledAtMs);
  const amount = roundUsd(Math.max(0.01, Number(input.amount) || 0));
  const currentBalance = roundUsd(
    Math.max(0, input.existingUser?.balance ?? input.seedInitialBalance ?? 0)
  );
  const { result, pnl } = calculateTradeSettlement({
    direction: input.direction,
    amount,
    payoutPercent: input.payoutPercent,
    entryPrice: input.entryPrice,
    exitPrice: input.exitPrice,
  });

  const stakeAlreadyDeducted = input.stakeAlreadyDeducted === true;
  const creditReturn = stakeAlreadyDeducted
    ? result === 'WIN'
      ? roundUsd(amount + pnl)
      : result === 'DRAW'
        ? amount
        : 0
    : pnl;
  const newBalance = roundUsd(Math.max(0, currentBalance + creditReturn));

  const cleanName =
    (input.displayName || input.existingUser?.displayName || 'Trader').trim().slice(0, 80) || 'Trader';
  const cleanCountry = (input.country ?? input.existingUser?.country ?? 'BD').trim().slice(0, 60);
  const rawEmail = (input.email ?? input.existingUser?.email ?? '').trim().toLowerCase().slice(0, 160);
  const verifiedFlag =
    input.emailVerified === true || input.existingUser?.emailVerified === true;

  const nextUser: Omit<QuotexUserDoc, 'createdAtMs' | 'updatedAtMs'> = {
    uid: input.uid,
    ...(rawEmail ? { email: rawEmail } : {}),
    ...(verifiedFlag ? { emailVerified: true } : {}),
    displayName: cleanName,
    country: cleanCountry,
    balance: newBalance,
    totalProfit: roundUsd((input.existingUser?.totalProfit ?? 0) + pnl),
    totalTurnover: roundUsd((input.existingUser?.totalTurnover ?? 0) + amount),
    wins: (input.existingUser?.wins ?? 0) + (result === 'WIN' ? 1 : 0),
    losses: (input.existingUser?.losses ?? 0) + (result === 'LOSS' ? 1 : 0),
    isPublicLeaderboard: true,
  };

  const nextTrade: QuotexTradeDoc = {
    id: input.tradeId,
    uid: input.uid,
    ...(input.symbol ? { symbol: input.symbol.slice(0, 24) } : {}),
    pair: input.pair.trim().slice(0, 40) || 'EUR/USD (OTC)',
    direction: toQuotexDirection(input.direction),
    amount,
    payoutPercent: Math.round(Number(input.payoutPercent) || 85),
    entryPrice: Number(input.entryPrice),
    exitPrice: Number(input.exitPrice),
    result,
    pnl,
    balanceAfter: newBalance,
    ...(typeof input.openedAt === 'number' && Number.isFinite(input.openedAt)
      ? { openedAt: Math.floor(input.openedAt) }
      : {}),
    ...(typeof input.expiresAt === 'number' && Number.isFinite(input.expiresAt)
      ? { expiresAt: Math.floor(input.expiresAt) }
      : {}),
    settledAt: settledAtMs,
    createdAtMs: settledAtMs,
  };

  const prevDaily =
    input.existingDailyBalance && input.existingDailyBalance.dateKey === dateKey
      ? input.existingDailyBalance
      : null;

  const otherDeducted =
    typeof input.otherOpenDeductedStakes === 'number' &&
    Number.isFinite(input.otherOpenDeductedStakes) &&
    input.otherOpenDeductedStakes > 0
      ? input.otherOpenDeductedStakes
      : 0;

  const initialOpeningBalance = stakeAlreadyDeducted
    ? roundUsd(currentBalance + amount + otherDeducted)
    : roundUsd(currentBalance + otherDeducted);

  const nextDailyBalance: Omit<DailyBalanceDoc, 'createdAtMs' | 'updatedAtMs'> = {
    dateKey,
    openingBalance: prevDaily ? roundUsd(prevDaily.openingBalance) : initialOpeningBalance,
    closingBalance: newBalance,
    netPnl: roundUsd((prevDaily?.netPnl ?? 0) + pnl),
    tradesCount: (prevDaily?.tradesCount ?? 0) + 1,
  };

  return {
    dateKey,
    result,
    pnl,
    newBalance,
    nextUser,
    nextTrade,
    nextDailyBalance,
  };
}

/**
 * Computes available Live trading balance displayed in UI by subtracting
 * un-deducted in-flight active live trade stakes (or optimistic opens not yet
 * committed to Supabase `profiles.live_balance`) from the authoritative balance.
 *
 * When `committedOpenTradeIds` is provided (from the exact same profile row
 * snapshot that produced `authoritativeSettledBalance`), any trade present in
 * that set is mathematically guaranteed to already be deducted from
 * `authoritativeSettledBalance` and will NEVER be subtracted twice even if an
 * RPC retry or out-of-order response leaves its ID inside `pendingUncommittedOpenIds`.
 */
export function computeAvailableLiveBalance(
  authoritativeSettledBalance: number,
  activeLiveTrades: readonly Pick<ActiveTrade, 'id' | 'amount' | 'stakeDeducted'>[] | readonly Pick<ActiveTrade, 'amount' | 'stakeDeducted'>[],
  pendingUncommittedOpenIds?: ReadonlySet<string>,
  committedOpenTradeIds?: ReadonlySet<string> | readonly string[]
): number {
  const safeBase =
    typeof authoritativeSettledBalance === 'number' && Number.isFinite(authoritativeSettledBalance)
      ? Math.max(0, authoritativeSettledBalance)
      : 0;
  const committedSet =
    committedOpenTradeIds instanceof Set
      ? committedOpenTradeIds
      : Array.isArray(committedOpenTradeIds)
        ? new Set(committedOpenTradeIds)
        : null;
  const openStakes = activeLiveTrades.reduce((sum, t) => {
    const id = 'id' in t && typeof t.id === 'string' ? t.id : '';
    if (id && committedSet?.has(id)) {
      return sum;
    }
    const isPendingCloudOpen =
      Boolean(id) && Boolean(pendingUncommittedOpenIds?.has(id));
    if (t.stakeDeducted === true && !isPendingCloudOpen) {
      return sum;
    }
    return sum + (Number.isFinite(t.amount) && t.amount > 0 ? t.amount : 0);
  }, 0);
  return roundUsd(Math.max(0, safeBase - openStakes));
}

/**
 * Applies exact 0ms settlement credits directly to the local live balance
 * (which already has every `stakeDeducted !== false` trade deducted on open).
 * Immune to stale cloud balance snapshots or overlapping in-flight opens.
 */
export function applyOptimisticSettlementsToLiveBalance(
  currentLiveBalance: number,
  settledItems: readonly {
    amount: number;
    result: QuotexTradeResult;
    pnl: number;
    stakeAlreadyDeductedLocally: boolean;
  }[]
): number {
  let next =
    typeof currentLiveBalance === 'number' && Number.isFinite(currentLiveBalance)
      ? Math.max(0, currentLiveBalance)
      : 0;
  for (const item of settledItems) {
    const amount = Number.isFinite(item.amount) && item.amount > 0 ? roundUsd(item.amount) : 0;
    const pnl = Number.isFinite(item.pnl) ? roundUsd(item.pnl) : 0;
    const delta = item.stakeAlreadyDeductedLocally
      ? item.result === 'WIN'
        ? roundUsd(amount + pnl)
        : item.result === 'DRAW'
          ? amount
          : 0
      : pnl;
    next = roundUsd(Math.max(0, next + delta));
  }
  return next;
}

export function shouldAcceptRealtimeProfileSnapshot(params: {
  incoming: Pick<QuotexUserDoc, 'uid' | 'balance' | 'wins' | 'losses' | 'totalProfit' | 'updatedAtMs'>;
  prevDoc: Pick<QuotexUserDoc, 'uid' | 'balance' | 'wins' | 'losses' | 'totalProfit' | 'updatedAtMs'> | null;
  hasPendingCloudOpen: boolean;
  hasPendingCloudSettlement: boolean;
  isSettling?: boolean;
  lastLocalMutationAtMs: number;
  lastConfirmedCloudUpdatedAtMs: number;
  isLoggedOut: boolean;
  hasCurrentUser: boolean;
}): boolean {
  const {
    incoming,
    prevDoc,
    hasPendingCloudOpen,
    hasPendingCloudSettlement,
    isSettling = false,
    lastLocalMutationAtMs,
    lastConfirmedCloudUpdatedAtMs,
    isLoggedOut,
    hasCurrentUser,
  } = params;

  if (isLoggedOut || !hasCurrentUser) {
    return true;
  }

  if (hasPendingCloudOpen || hasPendingCloudSettlement || isSettling) {
    return false;
  }

  const incomingUpdatedAt = incoming.updatedAtMs ?? 0;

  if (
    lastConfirmedCloudUpdatedAtMs > 0 &&
    (incomingUpdatedAt === 0 || incomingUpdatedAt < lastConfirmedCloudUpdatedAtMs)
  ) {
    return false;
  }

  const isEmptySwitchDoc =
    prevDoc !== null &&
    incoming.balance === 0 &&
    incoming.wins === 0 &&
    incoming.losses === 0 &&
    incoming.totalProfit === 0 &&
    (prevDoc.balance > 0 || prevDoc.wins > 0 || prevDoc.losses > 0 || prevDoc.totalProfit !== 0);

  const prevTradeCount = prevDoc !== null ? prevDoc.wins + prevDoc.losses : 0;
  const incomingTradeCount = incoming.wins + incoming.losses;
  const hasStaleLowerTradeCount = prevDoc !== null && incomingTradeCount < prevTradeCount;

  const isStaleDifferentUid =
    prevDoc !== null &&
    prevDoc.uid !== incoming.uid &&
    incomingTradeCount === prevTradeCount &&
    incomingUpdatedAt <= (prevDoc.updatedAtMs ?? 0);

  const isOlderThanLocalMutation =
    lastLocalMutationAtMs > 0 &&
    (incomingUpdatedAt === 0 || incomingUpdatedAt + 2_000 < lastLocalMutationAtMs);

  if (isEmptySwitchDoc || hasStaleLowerTradeCount || isStaleDifferentUid || isOlderThanLocalMutation) {
    return false;
  }

  return true;
}

export function quotexTradeDocToClosedTrade(docItem: QuotexTradeDoc): ClosedTrade {
  const outcome = toUiOutcome(docItem.result);
  const settledAt = docItem.settledAt ?? docItem.createdAtMs;
  const openedAt = docItem.openedAt ?? Math.max(0, settledAt - 60_000);
  const expiresAt = docItem.expiresAt ?? settledAt;
  const durationSec = Math.max(30, Math.round((expiresAt - openedAt) / 1000)) as ClosedTrade['durationSeconds'];
  const totalReturn =
    docItem.result === 'WIN'
      ? roundUsd(docItem.amount + docItem.pnl)
      : docItem.result === 'DRAW'
        ? roundUsd(docItem.amount)
        : 0;

  return {
    id: docItem.id,
    symbol: (docItem.symbol as ClosedTrade['symbol']) || 'EURUSD_OTC',
    pair: docItem.pair,
    direction: toUiDirection(docItem.direction),
    amount: docItem.amount,
    payoutPercent: docItem.payoutPercent,
    entryPrice: docItem.entryPrice,
    openedAt,
    expiresAt,
    durationSeconds: durationSec,
    closePrice: docItem.exitPrice,
    settledAt,
    outcome,
    profitLoss: docItem.pnl,
    totalReturn,
  };
}

export function quotexUsersToLeaderboardEntries(
  users: readonly QuotexUserDoc[],
  currentUid?: string | null
): LeaderboardEntry[] {
  const sorted = [...users].sort((a, b) => {
    if (b.totalProfit !== a.totalProfit) return b.totalProfit - a.totalProfit;
    return b.wins - a.wins;
  });

  let profitableRank = 0;
  return sorted.map((u) => {
    const tradesCount = Math.max(0, Math.floor(u.wins + u.losses));
    const winRate = tradesCount > 0 ? Math.round((u.wins / tradesCount) * 100) : 0;
    const isPositive = u.totalProfit > 0;
    if (isPositive) {
      profitableRank += 1;
    }
    return {
      rank: isPositive ? profitableRank : 0,
      uid: u.uid,
      traderName: u.displayName || 'Trader',
      country: u.country || 'BD',
      winRate,
      tradesCount,
      netProfit: roundUsd(u.totalProfit),
      isCurrentUser: Boolean(currentUid && u.uid === currentUid),
    };
  });
}

export function reconcileDailyBalancesFromClosedTrades(
  closedTrades: readonly ClosedTrade[],
  currentSettledBalance: number
): DailyBalanceDoc[] {
  if (closedTrades.length === 0) return [];
  const byDate = new Map<string, { netPnl: number; tradesCount: number }>();
  for (const t of closedTrades) {
    const dateKey = getUtcDateKey(t.settledAt);
    const bucket = byDate.get(dateKey);
    if (bucket) {
      bucket.netPnl = roundUsd(bucket.netPnl + t.profitLoss);
      bucket.tradesCount += 1;
    } else {
      byDate.set(dateKey, { netPnl: roundUsd(t.profitLoss), tradesCount: 1 });
    }
  }
  const sortedDatesDesc = Array.from(byDate.keys()).sort((a, b) => b.localeCompare(a));
  const rows: DailyBalanceDoc[] = [];
  let rollingClosing = roundUsd(Math.max(0, currentSettledBalance));
  for (const dateKey of sortedDatesDesc) {
    const bucket = byDate.get(dateKey)!;
    const netPnl = roundUsd(bucket.netPnl);
    const openingBalance = roundUsd(Math.max(0, rollingClosing - netPnl));
    rows.push({
      dateKey,
      openingBalance,
      closingBalance: rollingClosing,
      netPnl,
      tradesCount: bucket.tradesCount,
    });
    rollingClosing = openingBalance;
  }
  return rows;
}

/**
 * Selects the most advanced profile snapshot from concurrent settlement results
 * so out-of-order HTTP responses never regress wins/losses, turnover, or balance.
 */
export function pickMostAdvancedQuotexUser<T extends { nextUser: QuotexUserDoc }>(
  items: readonly T[]
): T | null {
  if (!Array.isArray(items) || items.length === 0) return null;
  let best = items[0];
  for (let i = 1; i < items.length; i += 1) {
    const candidate = items[i];
    const bestCount = (best.nextUser.wins ?? 0) + (best.nextUser.losses ?? 0);
    const candCount = (candidate.nextUser.wins ?? 0) + (candidate.nextUser.losses ?? 0);
    if (candCount > bestCount) {
      best = candidate;
      continue;
    }
    if (candCount < bestCount) continue;

    const bestTurn = best.nextUser.totalTurnover ?? 0;
    const candTurn = candidate.nextUser.totalTurnover ?? 0;
    if (candTurn > bestTurn) {
      best = candidate;
      continue;
    }
    if (candTurn < bestTurn) continue;

    if ((candidate.nextUser.updatedAtMs ?? 0) >= (best.nextUser.updatedAtMs ?? 0)) {
      best = candidate;
    }
  }
  return best;
}

/**
 * Runs async workers with bounded parallelism, preserving input order in the output array.
 * Individual worker rejections are returned cleanly as `{ ok: false, error }` so one transient
 * failure never aborts remaining trades in the batch.
 */
export async function runWithBoundedConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<Array<{ ok: true; value: R } | { ok: false; error: unknown }>> {
  const results: Array<{ ok: true; value: R } | { ok: false; error: unknown }> = new Array(items.length);
  if (items.length === 0) return results;
  const limit = Math.max(1, Math.min(items.length, Math.floor(concurrency) || 1));
  let cursor = 0;

  const runWorker = async () => {
    while (true) {
      const currentIdx = cursor;
      cursor += 1;
      if (currentIdx >= items.length) return;
      try {
        const value = await worker(items[currentIdx], currentIdx);
        results[currentIdx] = { ok: true, value };
      } catch (error) {
        results[currentIdx] = { ok: false, error };
      }
    }
  };

  const workers: Array<Promise<void>> = [];
  for (let w = 0; w < limit; w += 1) {
    workers.push(runWorker());
  }
  await Promise.all(workers);
  return results;
}


