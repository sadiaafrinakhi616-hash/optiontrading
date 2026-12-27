export type AccountTierId = 'STANDARD' | 'PRO' | 'VIP';

export interface AccountTierPerk {
  kind: 'percent' | 'promo';
  badgeLabel?: string;
  text: string;
}

export interface AccountTierDefinition {
  id: AccountTierId;
  title: string;
  subtitle: string;
  minBalance: number;
  minBalanceLabel: string | null;
  profitBonusPercent: number;
  accentColor: string;
  perks: readonly AccountTierPerk[];
}

export const ACCOUNT_TIERS: readonly AccountTierDefinition[] = [
  {
    id: 'STANDARD',
    title: 'STANDARD',
    subtitle: 'Level for beginners',
    minBalance: 0,
    minBalanceLabel: null,
    profitBonusPercent: 0,
    accentColor: '#24e629',
    perks: [
      {
        kind: 'percent',
        badgeLabel: '%',
        text: 'Basic percentage of profitability for all instruments',
      },
    ],
  },
  {
    id: 'PRO',
    title: 'PRO',
    subtitle: 'Level for casual traders',
    minBalance: 5000,
    minBalanceLabel: 'Balance from 5,000.00 $',
    profitBonusPercent: 2,
    accentColor: '#ff9100',
    perks: [
      {
        kind: 'percent',
        badgeLabel: '+2%',
        text: 'Increased percentage of profitability for all instruments',
      },
      {
        kind: 'promo',
        text: 'Promo codes from the market in mailings and promotions',
      },
    ],
  },
  {
    id: 'VIP',
    title: 'VIP',
    subtitle: 'Level for professional traders',
    minBalance: 10000,
    minBalanceLabel: 'Balance from 10,000.00 $',
    profitBonusPercent: 4,
    accentColor: '#a86bff',
    perks: [
      {
        kind: 'percent',
        badgeLabel: '+4%',
        text: 'Increased percentage of profitability for all instruments',
      },
      {
        kind: 'promo',
        text: 'Promo codes from the market in mailings and promotions',
      },
    ],
  },
] as const;

export function getAccountTierByLiveBalance(liveBalance: number): AccountTierDefinition {
  const safeBalance = Number.isFinite(liveBalance) && liveBalance > 0 ? liveBalance : 0;
  if (safeBalance >= 10000) return ACCOUNT_TIERS[2];
  if (safeBalance >= 5000) return ACCOUNT_TIERS[1];
  return ACCOUNT_TIERS[0];
}

export interface AccountTierProgress {
  currentTier: AccountTierDefinition;
  nextTier: AccountTierDefinition | null;
  safeBalance: number;
  remainingToNext: number;
  progressPercent: number;
}

export function getAccountTierProgress(liveBalance: number): AccountTierProgress {
  const safeBalance = Number.isFinite(liveBalance) && liveBalance > 0 ? liveBalance : 0;
  const currentTier = getAccountTierByLiveBalance(safeBalance);
  const nextTier =
    currentTier.id === 'STANDARD'
      ? ACCOUNT_TIERS[1]
      : currentTier.id === 'PRO'
        ? ACCOUNT_TIERS[2]
        : null;

  if (!nextTier) {
    return {
      currentTier,
      nextTier: null,
      safeBalance,
      remainingToNext: 0,
      progressPercent: 100,
    };
  }

  const span = Math.max(1, nextTier.minBalance - currentTier.minBalance);
  const gained = Math.max(0, safeBalance - currentTier.minBalance);
  const remainingToNext = Math.max(0, Math.round((nextTier.minBalance - safeBalance) * 100) / 100);
  const progressPercent = Math.min(100, Math.max(0, Math.round((gained / span) * 100)));

  return {
    currentTier,
    nextTier,
    safeBalance,
    remainingToNext,
    progressPercent,
  };
}
