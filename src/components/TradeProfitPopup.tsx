import React, { useEffect, useRef } from 'react';
import { ArrowDownRight, ArrowUpRight, X } from 'lucide-react';
import type { ClosedTrade } from '../shared/trading';

export const PROFIT_POPUP_DURATION_MS = 9000;
export const PROFIT_POPUP_EXIT_MS = 220;
export const PROFIT_POPUP_FRESH_WINDOW_MS = 20_000;
export const PROFIT_POPUP_MAX_VISIBLE = 3;

export interface ProfitPopupEntry {
  trade: ClosedTrade;
  createdAt: number;
  exiting: boolean;
}

export interface ProfitPopupDomRefs {
  guideLineEl: HTMLDivElement | null;
  beaconEl: HTMLDivElement | null;
  connectorEl: HTMLDivElement | null;
  cardWrapEl: HTMLDivElement | null;
}

export interface ProfitPopupLayoutResult {
  showAnchor: boolean;
  anchorX: number;
  anchorY: number;
  cardLeft: number;
  cardTop: number;
  cardWidth: number;
  cardHeight: number;
  connectorLeft: number;
  connectorWidth: number;
  connectorY: number;
  showConnector: boolean;
}

/**
 * Formats a positive net profit amount cleanly with tabular precision.
 * Always prefixes '+' and keeps exact 2 decimals so payouts read unmistakably.
 */
export function formatProfitPopupAmount(profitLoss: number): string {
  const safe = Number.isFinite(profitLoss) ? Math.abs(profitLoss) : 0;
  return `+$${safe.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatStakeCompact(amount: number): string {
  if (!Number.isFinite(amount)) return '$0';
  if (Math.abs(amount - Math.round(amount)) < 1e-6) {
    return `$${Math.round(amount)}`;
  }
  return `$${amount.toFixed(2)}`;
}

/**
 * Returns newly settled winning trades for the active symbol that have not been seen yet.
 * Old historical trades are excluded so page refresh or symbol switching never replays popups.
 */
export function selectFreshWinningTrades(params: {
  closedTrades: readonly ClosedTrade[];
  selectedSymbol: string;
  seenIds: ReadonlySet<string>;
  nowMs: number;
  freshWindowMs?: number;
}): ClosedTrade[] {
  const {
    closedTrades,
    selectedSymbol,
    seenIds,
    nowMs,
    freshWindowMs = PROFIT_POPUP_FRESH_WINDOW_MS,
  } = params;

  const fresh: ClosedTrade[] = [];
  for (const trade of closedTrades) {
    if (!trade || seenIds.has(trade.id)) continue;
    if (trade.symbol !== selectedSymbol) continue;
    if (trade.outcome !== 'WON') continue;
    if (!Number.isFinite(trade.profitLoss) || trade.profitLoss <= 0) continue;

    const settledAt = Number.isFinite(trade.settledAt) ? trade.settledAt : 0;
    const ageMs = nowMs - settledAt;
    if (ageMs < -5000 || ageMs > freshWindowMs) continue;

    fresh.push(trade);
  }
  return fresh;
}

/**
 * Pure layout solver for anchoring an Obsidian Glass profit ticket beside its
 * exact candle-close beacon on the chart, with viewport clamping and stacking.
 */
export function computeProfitPopupLayout(params: {
  anchorX: number | null;
  anchorY: number | null;
  paneWidth: number;
  paneHeight: number;
  stackIndex?: number;
  usedCardRects?: readonly { left: number; right: number; top: number; bottom: number }[];
}): ProfitPopupLayoutResult {
  const { paneWidth, paneHeight, stackIndex = 0, usedCardRects = [] } = params;
  const isCompact = paneWidth < 520;
  const cardWidth = isCompact ? Math.min(204, Math.max(176, paneWidth - 28)) : 228;
  const cardHeight = isCompact ? 80 : 86;
  const connectorGap = isCompact ? 14 : 24;
  const marginX = isCompact ? 10 : 14;
  const minTop = isCompact ? 58 : 68;
  const maxTop = Math.max(minTop, paneHeight - cardHeight - (isCompact ? 18 : 24));
  const maxLeft = Math.max(marginX, paneWidth - cardWidth - marginX);

  const hasValidAnchor =
    typeof params.anchorX === 'number' &&
    Number.isFinite(params.anchorX) &&
    typeof params.anchorY === 'number' &&
    Number.isFinite(params.anchorY) &&
    params.anchorX >= 6 &&
    params.anchorX <= paneWidth - 4 &&
    params.anchorY >= 6 &&
    params.anchorY <= paneHeight - 6;

  if (!hasValidAnchor) {
    const fallbackLeft = maxLeft;
    const fallbackTop = Math.min(maxTop, minTop + stackIndex * (cardHeight + 10));
    return {
      showAnchor: false,
      anchorX: 0,
      anchorY: 0,
      cardLeft: fallbackLeft,
      cardTop: fallbackTop,
      cardWidth,
      cardHeight,
      connectorLeft: 0,
      connectorWidth: 0,
      connectorY: 0,
      showConnector: false,
    };
  }

  const anchorX = params.anchorX as number;
  const anchorY = params.anchorY as number;

  // Prefer placing ticket cleanly to the left of the settlement candle (opposite the price axis)
  const roomOnLeft = anchorX - connectorGap - marginX;
  const roomOnRight = paneWidth - anchorX - connectorGap - marginX;
  const placeLeft = roomOnLeft >= cardWidth || roomOnLeft >= roomOnRight;

  const idealLeft = placeLeft
    ? anchorX - connectorGap - cardWidth
    : anchorX + connectorGap;
  const cardLeft = Math.max(marginX, Math.min(maxLeft, idealLeft));

  // Center vertically on the exact settlement price Y, then resolve overlaps with stacked tickets
  let cardTop = Math.max(minTop, Math.min(maxTop, anchorY - cardHeight / 2));
  const stepY = cardHeight + 10;

  for (let attempt = 0; attempt < 4; attempt += 1) {
    const hit = usedCardRects.some((r) => {
      const horizOverlap = !(cardLeft + cardWidth + 6 < r.left || cardLeft - 6 > r.right);
      const vertOverlap = !(cardTop + cardHeight + 6 < r.top || cardTop - 6 > r.bottom);
      return horizOverlap && vertOverlap;
    });
    if (!hit) break;
    if (cardTop - stepY >= minTop) {
      cardTop -= stepY;
    } else if (cardTop + stepY <= maxTop) {
      cardTop += stepY;
    } else {
      break;
    }
  }

  const cardRight = cardLeft + cardWidth;
  const connectorAligned =
    anchorY >= cardTop + 10 && anchorY <= cardTop + cardHeight - 10;

  let connectorLeft = 0;
  let connectorWidth = 0;
  let showConnector = false;

  if (connectorAligned) {
    if (placeLeft && cardRight < anchorX - 6) {
      connectorLeft = cardRight;
      connectorWidth = anchorX - cardRight - 6;
      showConnector = connectorWidth >= 6;
    } else if (!placeLeft && cardLeft > anchorX + 6) {
      connectorLeft = anchorX + 6;
      connectorWidth = cardLeft - (anchorX + 6);
      showConnector = connectorWidth >= 6;
    }
  }

  return {
    showAnchor: true,
    anchorX,
    anchorY,
    cardLeft,
    cardTop,
    cardWidth,
    cardHeight,
    connectorLeft,
    connectorWidth,
    connectorY: anchorY,
    showConnector,
  };
}

interface TradeProfitPopupItemProps {
  entry: ProfitPopupEntry;
  isLightTheme: boolean;
  onDismiss: (id: string) => void;
  onHoverChange: (id: string, hovered: boolean) => void;
  registerDom: (id: string, refs: ProfitPopupDomRefs | null) => void;
}

const TradeProfitPopupItem: React.FC<TradeProfitPopupItemProps> = ({
  entry,
  isLightTheme,
  onDismiss,
  onHoverChange,
  registerDom,
}) => {
  const { trade, exiting } = entry;
  const guideLineRef = useRef<HTMLDivElement | null>(null);
  const beaconRef = useRef<HTMLDivElement | null>(null);
  const connectorRef = useRef<HTMLDivElement | null>(null);
  const cardWrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    registerDom(trade.id, {
      guideLineEl: guideLineRef.current,
      beaconEl: beaconRef.current,
      connectorEl: connectorRef.current,
      cardWrapEl: cardWrapRef.current,
    });
    return () => {
      registerDom(trade.id, null);
    };
  }, [registerDom, trade.id]);

  const profitText = formatProfitPopupAmount(trade.profitLoss);
  const stakeText = formatStakeCompact(trade.amount);
  const payoutText = `+${Math.round(trade.payoutPercent)}%`;
  const isUp = trade.direction === 'UP';

  return (
    <>
      {/* Vertical settlement guide line pinned to the closing candle */}
      <div
        ref={guideLineRef}
        aria-hidden="true"
        style={{
          display: 'none',
          left: 0,
          top: 0,
          bottom: 0,
          width: '1px',
          background: isLightTheme
            ? 'linear-gradient(180deg, transparent 0%, rgba(5,150,105,0.45) 18%, rgba(5,150,105,0.68) 50%, rgba(5,150,105,0.45) 82%, transparent 100%)'
            : 'linear-gradient(180deg, transparent 0%, rgba(16,245,157,0.34) 18%, rgba(16,245,157,0.75) 50%, rgba(16,245,157,0.34) 82%, transparent 100%)',
        }}
        className={`pointer-events-none absolute will-change-transform transition-opacity duration-200 ${
          exiting ? 'opacity-0' : 'opacity-100'
        }`}
      />

      {/* Precision horizontal hairline connector from settlement beacon to ticket */}
      <div
        ref={connectorRef}
        aria-hidden="true"
        style={{
          display: 'none',
          left: 0,
          top: 0,
          height: '1px',
          background: isLightTheme
            ? 'rgba(5, 150, 105, 0.55)'
            : 'rgba(16, 245, 157, 0.65)',
        }}
        className={`pointer-events-none absolute will-change-transform transition-opacity duration-200 ${
          exiting ? 'opacity-0' : 'opacity-100'
        }`}
      />

      {/* Double-ring settlement anchor target on exact candle close coordinate */}
      <div
        ref={beaconRef}
        aria-hidden="true"
        style={{ display: 'none', left: 0, top: 0 }}
        className={`pointer-events-none absolute will-change-transform transition-opacity duration-200 ${
          exiting ? 'opacity-0' : 'opacity-100'
        }`}
      >
        <div
          className="profit-beacon-ripple absolute left-0 top-0 w-3.5 h-3.5 rounded-full"
          style={{
            border: isLightTheme
              ? '1.5px solid rgba(5, 150, 105, 0.7)'
              : '1.5px solid rgba(16, 245, 157, 0.85)',
          }}
        />
        <div
          className="absolute left-0 top-0 -translate-x-1/2 -translate-y-1/2 w-3 h-3 rounded-full flex items-center justify-center"
          style={{
            background: isLightTheme ? '#059669' : '#10f59d',
            boxShadow: isLightTheme
              ? '0 0 0 2px rgba(255,255,255,0.92), 0 0 12px rgba(5,150,105,0.45)'
              : '0 0 0 2px rgba(7,12,18,0.92), 0 0 14px rgba(16,245,157,0.65)',
          }}
        >
          <span className="w-1.5 h-1.5 rounded-full bg-white" />
        </div>
      </div>

      {/* Floating Obsidian Glass Settlement Ticket */}
      <div
        ref={cardWrapRef}
        data-testid={`trade-profit-popup-${trade.id}`}
        role="status"
        aria-live="polite"
        style={{ display: 'none', left: 0, top: 0 }}
        className="pointer-events-auto absolute will-change-transform z-[2]"
        onPointerEnter={() => onHoverChange(trade.id, true)}
        onPointerLeave={() => onHoverChange(trade.id, false)}
      >
        <div
          style={
            {
              '--profit-duration': `${PROFIT_POPUP_DURATION_MS}ms`,
              background: isLightTheme
                ? 'linear-gradient(135deg, rgba(255,255,255,0.97) 0%, rgba(236,253,245,0.95) 100%)'
                : 'linear-gradient(135deg, rgba(9,16,24,0.95) 0%, rgba(6,10,16,0.93) 58%, rgba(8,24,18,0.94) 100%)',
              border: isLightTheme
                ? '1px solid rgba(5, 150, 105, 0.24)'
                : '1px solid rgba(52, 211, 153, 0.30)',
              boxShadow: isLightTheme
                ? '0 14px 32px -10px rgba(15, 23, 42, 0.22), 0 0 20px -8px rgba(5, 150, 105, 0.24)'
                : '0 18px 40px -12px rgba(0, 0, 0, 0.90), 0 0 28px -10px rgba(16, 245, 157, 0.32)',
            } as React.CSSProperties
          }
          className={`profit-card-surface relative overflow-hidden rounded-xl backdrop-blur-md px-3.5 py-2.5 select-none ${
            exiting ? 'profit-card-exit' : 'profit-card-enter'
          }`}
        >
          {/* Subtle top specular emerald shimmer edge */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-4 top-0 h-px"
            style={{
              background: isLightTheme
                ? 'linear-gradient(90deg, transparent, rgba(5,150,105,0.55), transparent)'
                : 'linear-gradient(90deg, transparent, rgba(16,245,157,0.82), transparent)',
            }}
          />

          {/* Header row: check emblem + quiet title + dismiss button */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span
                aria-hidden="true"
                className={`w-5 h-5 rounded-md flex items-center justify-center shrink-0 border ${
                  isLightTheme
                    ? 'bg-emerald-500/12 border-emerald-600/25 text-emerald-700'
                    : 'bg-emerald-400/14 border-emerald-300/30 text-[#10f59d]'
                }`}
              >
                <svg
                  viewBox="0 0 14 14"
                  className="w-3 h-3"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.1"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M2.5 7.4L5.6 10.3L11.5 3.7" className="profit-check-path" />
                </svg>
              </span>
              <span
                className={`text-[11px] font-semibold tracking-[0.02em] truncate ${
                  isLightTheme ? 'text-slate-800' : 'text-slate-100'
                }`}
              >
                Trade won
              </span>
            </div>

            <button
              type="button"
              onClick={() => onDismiss(trade.id)}
              data-testid={`trade-profit-popup-close-${trade.id}`}
              aria-label="Dismiss profit notification"
              className={`w-5 h-5 rounded-md flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                isLightTheme
                  ? 'text-slate-400 hover:text-slate-800 hover:bg-slate-900/8'
                  : 'text-slate-400 hover:text-white hover:bg-white/10'
              }`}
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>

          {/* Hero payout figure + unboxed return percentage */}
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span
              className={`font-mono tabular-nums text-[20px] leading-none font-bold tracking-tight ${
                isLightTheme ? 'text-emerald-700' : 'text-[#10f59d]'
              }`}
              style={
                isLightTheme
                  ? undefined
                  : { textShadow: '0 0 18px rgba(16, 245, 157, 0.28)' }
              }
            >
              {profitText}
            </span>
            <span
              className={`font-mono tabular-nums text-[11px] font-semibold shrink-0 ${
                isLightTheme ? 'text-emerald-700/80' : 'text-emerald-300/85'
              }`}
            >
              {payoutText}
            </span>
          </div>

          {/* Unboxed clean metadata line (zero pills) */}
          <div
            className={`mt-2 pt-1.5 border-t flex items-center gap-1.5 text-[10.5px] leading-none whitespace-nowrap overflow-hidden ${
              isLightTheme
                ? 'border-slate-900/8 text-slate-600'
                : 'border-white/[0.08] text-slate-300/85'
            }`}
          >
            <span className="font-semibold truncate">{trade.pair}</span>
            <span aria-hidden="true" className="opacity-45">
              ·
            </span>
            <span className="inline-flex items-center gap-0.5 shrink-0 font-medium">
              {isUp ? (
                <ArrowUpRight className="w-3 h-3 text-emerald-400" aria-hidden="true" />
              ) : (
                <ArrowDownRight className="w-3 h-3 text-rose-400" aria-hidden="true" />
              )}
              {isUp ? 'Up' : 'Down'}
            </span>
            <span aria-hidden="true" className="opacity-45">
              ·
            </span>
            <span className="font-mono tabular-nums shrink-0">{stakeText} stake</span>
          </div>

          {/* Bottom hairline auto-dismiss countdown bar (compositor-only scaleX) */}
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute inset-x-0 bottom-0 h-[2px] ${
              isLightTheme ? 'bg-emerald-600/10' : 'bg-white/[0.05]'
            }`}
          >
            <div
              className="profit-progress-bar h-full w-full"
              style={{
                background: isLightTheme
                  ? 'linear-gradient(90deg, #059669, #10b981)'
                  : 'linear-gradient(90deg, rgba(16,185,129,0.55), #10f59d)',
              }}
            />
          </div>
        </div>
      </div>
    </>
  );
};

interface TradeProfitPopupLayerProps {
  entries: readonly ProfitPopupEntry[];
  isLightTheme: boolean;
  onDismiss: (id: string) => void;
  onHoverChange: (id: string, hovered: boolean) => void;
  registerDom: (id: string, refs: ProfitPopupDomRefs | null) => void;
}

export const TradeProfitPopupLayer: React.FC<TradeProfitPopupLayerProps> = ({
  entries,
  isLightTheme,
  onDismiss,
  onHoverChange,
  registerDom,
}) => {
  if (entries.length === 0) return null;

  return (
    <div
      data-testid="trade-profit-popup-layer"
      className="pointer-events-none absolute inset-0 z-[14] overflow-hidden"
    >
      {entries.map((entry) => (
        <TradeProfitPopupItem
          key={entry.trade.id}
          entry={entry}
          isLightTheme={isLightTheme}
          onDismiss={onDismiss}
          onHoverChange={onHoverChange}
          registerDom={registerDom}
        />
      ))}
    </div>
  );
};
