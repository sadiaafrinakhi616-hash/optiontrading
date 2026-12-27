import React, { useEffect } from 'react';
import { Tag, X } from 'lucide-react';
import {
  ACCOUNT_TIERS,
  getAccountTierProgress,
  type AccountTierDefinition,
  type AccountTierId,
} from '../shared/accountTier';
import { formatCurrency } from '../shared/trading';

interface AccountTierIconProps {
  tierId: AccountTierId;
  size?: 'xs' | 'sm' | 'lg';
  showBonusBadge?: boolean;
}

export const AccountTierIcon: React.FC<AccountTierIconProps> = ({
  tierId,
  size = 'sm',
  showBonusBadge = false,
}) => {
  const dimClass =
    size === 'xs'
      ? 'w-4 h-4'
      : size === 'sm'
        ? 'w-5 h-5'
        : 'w-14 h-14';

  const bonusText = tierId === 'PRO' ? '+2%' : tierId === 'VIP' ? '+4%' : null;
  const bonusBg = tierId === 'PRO' ? 'bg-[#ff9100]' : 'bg-[#a86bff]';

  return (
    <span className="relative inline-flex items-center justify-center shrink-0">
      {tierId === 'STANDARD' && (
        <svg
          viewBox="0 0 64 64"
          className={dimClass}
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M55 12L9 30.5L25.5 36.2L55 12Z"
            stroke="#24e629"
            strokeWidth={size === 'lg' ? 2.6 : 4.2}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          <path
            d="M55 12L36.5 52L25.5 36.2L55 12Z"
            stroke="#24e629"
            strokeWidth={size === 'lg' ? 2.6 : 4.2}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          <path
            d="M25.5 36.2L24.5 49.5L32.8 41.2"
            stroke="#24e629"
            strokeWidth={size === 'lg' ? 2.6 : 4.2}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          {size === 'lg' && (
            <>
              <path d="M18 17V21M16 19H20" stroke="#24e629" strokeWidth="2.2" strokeLinecap="round" />
              <circle cx="46" cy="50" r="2" fill="#24e629" />
            </>
          )}
        </svg>
      )}

      {tierId === 'PRO' && (
        <svg
          viewBox="0 0 64 64"
          className={dimClass}
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M20 14H44V27C44 34.18 38.63 40 32 40C25.37 40 20 34.18 20 27V14Z"
            stroke="#ff9100"
            strokeWidth={size === 'lg' ? 2.6 : 4.2}
            strokeLinejoin="round"
          />
          <path
            d="M20 19H12.5C12.5 26 15.2 30.2 20 31.2"
            stroke="#ff9100"
            strokeWidth={size === 'lg' ? 2.6 : 4.2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M44 19H51.5C51.5 26 48.8 30.2 44 31.2"
            stroke="#ff9100"
            strokeWidth={size === 'lg' ? 2.6 : 4.2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M32 40V48M22 52H42M24 48H40V52H24V48Z"
            stroke="#ff9100"
            strokeWidth={size === 'lg' ? 2.6 : 4.2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {size === 'lg' && (
            <>
              <path d="M14 42V46M12 44H16" stroke="#ff9100" strokeWidth="2.1" strokeLinecap="round" />
              <circle cx="49" cy="43" r="1.8" fill="#ff9100" />
            </>
          )}
        </svg>
      )}

      {tierId === 'VIP' && (
        <svg
          viewBox="0 0 64 64"
          className={dimClass}
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M17 16H47L56 29L32 54L8 29L17 16Z"
            stroke="#a86bff"
            strokeWidth={size === 'lg' ? 2.6 : 4.2}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          <path
            d="M8 29H56"
            stroke="#a86bff"
            strokeWidth={size === 'lg' ? 2.2 : 3.4}
            strokeLinejoin="round"
          />
          <path
            d="M25 16L21 29L32 54L43 29L39 16"
            stroke="#a86bff"
            strokeWidth={size === 'lg' ? 2.2 : 3.2}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          {size === 'lg' && (
            <>
              <path d="M16 49V53M14 51H18" stroke="#a86bff" strokeWidth="2.1" strokeLinecap="round" />
              <circle cx="49" cy="48" r="1.8" fill="#a86bff" />
            </>
          )}
        </svg>
      )}

      {showBonusBadge && size === 'lg' && bonusText && (
        <span
          className={`absolute -top-2 -right-2.5 w-10 h-10 rounded-full ${bonusBg} text-white text-[11px] font-extrabold flex items-center justify-center shadow-lg border-2 border-[#252b37] leading-none`}
        >
          {bonusText}
        </span>
      )}
    </span>
  );
};

interface AccountTierCardItemProps {
  tier: AccountTierDefinition;
  isActive: boolean;
}

const AccountTierCardItem: React.FC<AccountTierCardItemProps> = ({ tier, isActive }) => {
  return (
    <div
      data-testid={`account-tier-card-${tier.id.toLowerCase()}`}
      className={`rounded-xl border px-4 py-4 sm:px-5 sm:py-5 transition-colors flex flex-col sm:flex-row sm:items-start gap-4 ${
        isActive
          ? 'bg-[#2a303d] border-white/[0.16]'
          : 'bg-[#232833] border-white/[0.08]'
      }`}
    >
      {/* Left emblem + ACTIVE/INACTIVE status pill */}
      <div className="flex sm:flex-col items-center justify-between sm:justify-center gap-2.5 sm:w-[92px] shrink-0">
        <AccountTierIcon tierId={tier.id} size="lg" showBonusBadge />
        <span
          data-testid={`account-tier-status-${tier.id.toLowerCase()}`}
          className={`inline-flex items-center justify-center min-w-[74px] px-3 py-1 rounded-full text-[10.5px] font-extrabold uppercase tracking-wider leading-none ${
            isActive
              ? 'bg-[#1da1f2] text-white shadow-[0_2px_10px_rgba(29,161,242,0.4)]'
              : 'bg-[#3c4353] text-slate-200/85'
          }`}
        >
          {isActive ? 'ACTIVE' : 'INACTIVE'}
        </span>
      </div>

      {/* Right tier title, requirement pill, subtitle, and perks */}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2.5">
          <h3 className="text-lg sm:text-[19px] font-extrabold tracking-wide text-white leading-none">
            {tier.title}
          </h3>
          {tier.minBalanceLabel && (
            <span className="inline-flex items-center px-2.5 py-1 rounded-md bg-[#3c4353] text-slate-100 text-[11px] font-semibold font-mono tabular-nums leading-none">
              {tier.minBalanceLabel}
            </span>
          )}
        </div>

        <p className="text-xs sm:text-[13px] font-semibold text-slate-200/90 mt-2">
          {tier.subtitle}
        </p>

        <div className="mt-3 flex flex-col gap-2.5">
          {tier.perks.map((perk, idx) => (
            <div key={idx} className="flex items-start gap-2.5">
              <span
                className="w-7 h-7 rounded-md bg-[#383f4e] flex items-center justify-center shrink-0 text-[10px] font-extrabold leading-none"
                style={{ color: tier.accentColor }}
                aria-hidden="true"
              >
                {perk.kind === 'percent' ? (
                  perk.badgeLabel ?? '%'
                ) : (
                  <Tag className="w-3.5 h-3.5" />
                )}
              </span>
              <span className="text-xs text-slate-300/85 leading-snug pt-0.5">
                {perk.text}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

interface AccountTierCardsProps {
  liveBalance: number;
}

export const AccountTierCards: React.FC<AccountTierCardsProps> = ({ liveBalance }) => {
  const { currentTier } = getAccountTierProgress(liveBalance);
  return (
    <div className="flex flex-col gap-3" data-testid="account-tier-cards">
      {ACCOUNT_TIERS.map((tier) => (
        <AccountTierCardItem
          key={tier.id}
          tier={tier}
          isActive={tier.id === currentTier.id}
        />
      ))}
    </div>
  );
};

interface AccountTierModalProps {
  open: boolean;
  liveBalance: number;
  onClose: () => void;
  onDeposit?: () => void;
}

export const AccountTierModal: React.FC<AccountTierModalProps> = ({
  open,
  liveBalance,
  onClose,
  onDeposit,
}) => {
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open) return null;

  const progress = getAccountTierProgress(liveBalance);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="Live Account Levels"
      data-testid="account-tier-modal"
    >
      <div
        className="fixed inset-0 bg-black/75 backdrop-blur-[2px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <div className="relative z-10 w-full max-w-[460px] max-h-[90vh] overflow-y-auto rounded-2xl bg-[#1a1f28] border border-white/[0.1] shadow-[0_24px_60px_rgba(0,0,0,0.85)] p-4 sm:p-5">
        <div className="flex items-start justify-between gap-3 mb-3.5">
          <div>
            <h2 className="text-sm font-bold uppercase tracking-wider text-white">
              Account Levels
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Live balance:{' '}
              <span className="font-mono tabular-nums font-semibold text-white">
                {formatCurrency(progress.safeBalance)}
              </span>{' '}
              · Status:{' '}
              <span
                className="font-bold"
                style={{ color: progress.currentTier.accentColor }}
              >
                {progress.currentTier.title}
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close account levels"
            className="w-8 h-8 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-slate-300 hover:text-white flex items-center justify-center transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {progress.nextTier ? (
          <div className="mb-3.5 rounded-xl bg-[#232833] border border-white/[0.08] px-3.5 py-2.5">
            <div className="flex items-center justify-between gap-2 text-[11px] mb-1.5">
              <span className="text-slate-300 font-medium">
                {formatCurrency(progress.remainingToNext)} more for{' '}
                <strong style={{ color: progress.nextTier.accentColor }}>
                  {progress.nextTier.title}
                </strong>
              </span>
              <span className="font-mono tabular-nums text-slate-400 font-semibold">
                {progress.progressPercent}%
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
              <div
                className="h-full rounded-full transition-all duration-300"
                style={{
                  width: `${progress.progressPercent}%`,
                  backgroundColor: progress.nextTier.accentColor,
                }}
              />
            </div>
          </div>
        ) : (
          <div className="mb-3.5 rounded-xl bg-[#a86bff]/12 border border-[#a86bff]/30 px-3.5 py-2 text-xs font-semibold text-[#d3b3ff]">
            VIP level active — highest account tier unlocked.
          </div>
        )}

        <AccountTierCards liveBalance={liveBalance} />

        {progress.nextTier && onDeposit && (
          <button
            type="button"
            onClick={() => {
              onClose();
              onDeposit();
            }}
            className="mt-4 w-full py-2.5 rounded-xl bg-[#00c853] hover:bg-[#00e676] text-[#04140a] text-xs font-bold transition-colors cursor-pointer"
          >
            + Deposit to Upgrade to {progress.nextTier.title}
          </button>
        )}
      </div>
    </div>
  );
};
