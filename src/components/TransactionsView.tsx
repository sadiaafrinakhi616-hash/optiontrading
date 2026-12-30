import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  XCircle,
} from 'lucide-react';
import type { DailyBalanceDoc } from '../shared/quotexPersistence';
import { formatCurrency, type WalletTransaction } from '../shared/trading';

interface TransactionsViewProps {
  transactions: WalletTransaction[];
  dailyBalances?: DailyBalanceDoc[];
}

type TxFilter = 'ALL' | 'DEPOSIT' | 'WITHDRAWAL' | 'TRADES' | 'DAILY';

const PAGE_SIZE = 12;

function formatLedgerDateTime(timestamp: number): string {
  const d = new Date(timestamp);
  if (Number.isNaN(d.getTime())) return '—';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy}, ${hh}:${min}:${ss}`;
}

function formatDisplayTxId(tx: WalletTransaction): string {
  const raw = (tx.requestId || tx.id || '').replace(/^tx[-_]/i, '');
  const digitsOrCore = raw.replace(/^(dep|wd|req)[-_]/i, '');
  if (digitsOrCore.length <= 14) return digitsOrCore || '—';
  return `${digitsOrCore.slice(0, 12)}`;
}

function resolvePaymentMethod(tx: WalletTransaction): string {
  if (tx.network && tx.network.trim().length > 0) return tx.network.trim();
  const raw = (tx.methodOrAsset || '').trim();
  const paren = raw.match(/^(?:Live Deposit|Live Withdrawal)\s*\((.+)\)$/i);
  if (paren?.[1]) return paren[1].trim();
  return raw || 'Account Wallet';
}

export const TransactionsView: React.FC<TransactionsViewProps> = ({
  transactions,
  dailyBalances = [],
}) => {
  const [filter, setFilter] = useState<TxFilter>('ALL');
  const [page, setPage] = useState(1);

  const filtered = useMemo(() => {
    if (filter === 'ALL') {
      return transactions.filter((t) => t.type === 'DEPOSIT' || t.type === 'WITHDRAWAL');
    }
    if (filter === 'DEPOSIT') return transactions.filter((t) => t.type === 'DEPOSIT');
    if (filter === 'WITHDRAWAL') return transactions.filter((t) => t.type === 'WITHDRAWAL');
    if (filter === 'TRADES') return transactions.filter((t) => t.type.startsWith('TRADE_'));
    return [];
  }, [transactions, filter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);

  useEffect(() => {
    setPage(1);
  }, [filter]);

  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const pageRows = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filtered.slice(start, start + PAGE_SIZE);
  }, [filtered, safePage]);

  return (
    <div className="flex-1 overflow-auto p-3.5 sm:p-6 lg:p-8 bg-[#050709]">
      <div className="max-w-6xl mx-auto flex flex-col gap-4 sm:gap-5">
        {/* Top Title + Filter Bar */}
        <div className="card-3d-black rounded-2xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h1
              className="text-xl sm:text-2xl font-bold text-white tracking-tight"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              Transactions
            </h1>
            <p className="text-xs sm:text-sm text-slate-400 mt-0.5">
              Deposit and withdrawal history. Use the Trades or Daily Balances tabs for trade records.
            </p>
          </div>

          <div
            role="group"
            aria-label="Filter transactions"
            className="flex flex-wrap items-center gap-1.5 p-1 well-3d-black rounded-xl self-start lg:self-auto w-full sm:w-auto"
          >
            {(
              [
                { id: 'ALL', label: 'All' },
                { id: 'DEPOSIT', label: 'Deposits' },
                { id: 'WITHDRAWAL', label: 'Withdrawals' },
                { id: 'TRADES', label: 'Trades' },
                { id: 'DAILY', label: 'Daily Balances' },
              ] as { id: TxFilter; label: string }[]
            ).map((btn) => (
              <button
                key={btn.id}
                type="button"
                data-testid={`transactions-filter-${btn.id.toLowerCase()}`}
                onClick={() => setFilter(btn.id)}
                className={`flex-1 sm:flex-none px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
                  filter === btn.id
                    ? 'btn-3d-black text-white border-white/20'
                    : 'text-slate-400 hover:text-white border border-transparent'
                }`}
              >
                {btn.label}
              </button>
            ))}
          </div>
        </div>

        {/* Main Ledger Card (Black 3D) */}
        <div className="card-3d-black rounded-2xl overflow-hidden">
          {filter === 'DAILY' ? (
            dailyBalances.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-400">
                No UTC daily balance records yet. Settle a Live trade to create today&apos;s snapshot.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse min-w-[540px]">
                  <thead className="border-b border-white/[0.08] bg-black/40 text-xs font-medium text-slate-400">
                    <tr>
                      <th className="py-3.5 px-4">UTC Date</th>
                      <th className="py-3.5 px-4 text-right">Trades</th>
                      <th className="py-3.5 px-4 text-right">Opening Balance</th>
                      <th className="py-3.5 px-4 text-right">Net P&amp;L</th>
                      <th className="py-3.5 px-4 text-right">Closing Balance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06] text-xs">
                    {dailyBalances.map((row) => (
                      <tr key={row.dateKey} className="hover:bg-white/[0.03] transition-colors">
                        <td className="py-3.5 px-4 font-mono tabular-nums font-semibold text-white whitespace-nowrap">
                          {row.dateKey}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-300 whitespace-nowrap">
                          {row.tradesCount}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-300 whitespace-nowrap">
                          {formatCurrency(row.openingBalance)}
                        </td>
                        <td
                          className={`py-3.5 px-4 text-right font-mono tabular-nums font-bold whitespace-nowrap ${
                            row.netPnl > 0
                              ? 'text-[#00c853]'
                              : row.netPnl < 0
                                ? 'text-[#ff4b4b]'
                                : 'text-slate-300'
                          }`}
                        >
                          {formatCurrency(row.netPnl, true)}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-100 whitespace-nowrap">
                          {formatCurrency(row.closingBalance)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          ) : filtered.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-400">
              No transactions match this filter yet.
            </div>
          ) : (
            <>
              {/* Phone Screen Layout (< md) matching reference mobile card */}
              <div className="md:hidden" data-testid="transactions-mobile-list">
                <div className="px-4 py-3 border-b border-white/[0.08] bg-black/40 flex items-center justify-between text-xs font-semibold text-slate-400">
                  <span>Transaction ID</span>
                  <span>Amount</span>
                </div>
                <div className="divide-y divide-white/[0.07]">
                  {pageRows.map((tx) => {
                    const signedAmount =
                      tx.type === 'WITHDRAWAL'
                        ? -Math.abs(tx.amount)
                        : tx.type === 'DEPOSIT'
                          ? Math.abs(tx.amount)
                          : tx.amount;
                    const isPositive = signedAmount > 0;
                    const isNegative = signedAmount < 0;
                    const typeLabel =
                      tx.type === 'DEPOSIT'
                        ? 'Deposit'
                        : tx.type === 'WITHDRAWAL'
                          ? 'Withdrawal'
                          : tx.type === 'TRADE_WIN'
                            ? 'Trade Payout'
                            : tx.type === 'TRADE_TIE'
                              ? 'Trade Refund'
                              : 'Trade Loss';

                    const statusColor =
                      tx.status === 'COMPLETED'
                        ? 'text-[#00c853]'
                        : tx.status === 'REJECTED'
                          ? 'text-[#ff4b4b]'
                          : 'text-amber-400';

                    const statusLabel =
                      tx.status === 'COMPLETED'
                        ? 'Completed'
                        : tx.status === 'REJECTED'
                          ? 'Rejected'
                          : 'Pending';

                    return (
                      <div
                        key={`mob-${tx.id}`}
                        data-testid={`tx-mobile-row-${tx.id}`}
                        className="px-4 py-3.5 flex flex-col gap-1.5 hover:bg-white/[0.02] transition-colors"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[13px] font-mono tabular-nums font-semibold text-white truncate">
                            {formatDisplayTxId(tx)}
                          </span>
                          <span
                            data-testid={`tx-amount-${tx.id}`}
                            className={`text-[14px] font-mono tabular-nums font-bold shrink-0 ${
                              isPositive
                                ? 'text-[#00c853]'
                                : isNegative
                                  ? 'text-[#ff4b4b]'
                                  : 'text-slate-300'
                            }`}
                          >
                            {formatCurrency(signedAmount, true)}
                          </span>
                        </div>

                        <div className="flex items-center justify-between gap-2 text-[12px]">
                          <span className="font-mono tabular-nums text-slate-300">
                            {formatLedgerDateTime(tx.timestamp)}
                          </span>
                          <span className="text-slate-200 font-medium truncate max-w-[165px]">
                            {resolvePaymentMethod(tx)}
                          </span>
                        </div>

                        <div className="flex items-center justify-between gap-2 text-[12px]">
                          <span className={`inline-flex items-center gap-1 font-semibold ${statusColor}`}>
                            {tx.status === 'COMPLETED' ? (
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            ) : tx.status === 'REJECTED' ? (
                              <XCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            ) : (
                              <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            )}
                            <span>{statusLabel}</span>
                          </span>
                          <span className="text-slate-400 font-medium">{typeLabel}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* PC / Desktop Table Layout (md+) matching reference desktop table */}
              <div className="hidden md:block overflow-x-auto" data-testid="transactions-desktop-table">
                <table className="w-full text-left border-collapse min-w-[740px]">
                  <thead className="border-b border-white/[0.08] bg-black/45 text-[12px] font-semibold text-slate-400">
                    <tr>
                      <th className="py-3.5 px-4">Transaction ID</th>
                      <th className="py-3.5 px-4">Date &amp; Time</th>
                      <th className="py-3.5 px-4">Status</th>
                      <th className="py-3.5 px-4">Type</th>
                      <th className="py-3.5 px-4">Payment System</th>
                      <th className="py-3.5 px-4 text-right">Amount</th>
                      <th className="py-3.5 px-4 text-right">Balance After</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06] text-[12.5px]">
                    {pageRows.map((tx) => {
                      const signedAmount =
                        tx.type === 'WITHDRAWAL'
                          ? -Math.abs(tx.amount)
                          : tx.type === 'DEPOSIT'
                            ? Math.abs(tx.amount)
                            : tx.amount;
                      const isPositive = signedAmount > 0;
                      const isNegative = signedAmount < 0;
                      const typeLabel =
                        tx.type === 'DEPOSIT'
                          ? 'Deposit'
                          : tx.type === 'WITHDRAWAL'
                            ? 'Withdrawal'
                            : tx.type === 'TRADE_WIN'
                              ? 'Trade Payout'
                              : tx.type === 'TRADE_TIE'
                                ? 'Trade Refund'
                                : 'Trade Loss';

                      const statusLabel =
                        tx.status === 'COMPLETED'
                          ? 'Completed'
                          : tx.status === 'REJECTED'
                            ? 'Rejected'
                            : 'Pending';

                      const statusColor =
                        tx.status === 'COMPLETED'
                          ? 'text-[#00c853]'
                          : tx.status === 'REJECTED'
                            ? 'text-[#ff4b4b]'
                            : 'text-amber-400';

                      return (
                        <tr
                          key={tx.id}
                          data-testid={`tx-desktop-row-${tx.id}`}
                          title={tx.note}
                          className="hover:bg-white/[0.03] transition-colors"
                        >
                          <td className="py-3.5 px-4 font-mono tabular-nums font-medium text-slate-200 whitespace-nowrap">
                            {formatDisplayTxId(tx)}
                          </td>
                          <td className="py-3.5 px-4 font-mono tabular-nums text-slate-300 whitespace-nowrap">
                            {formatLedgerDateTime(tx.timestamp)}
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <span className={`inline-flex items-center gap-1.5 font-semibold ${statusColor}`}>
                              {tx.status === 'COMPLETED' ? (
                                <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                              ) : tx.status === 'REJECTED' ? (
                                <XCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                              ) : (
                                <Clock className="w-4 h-4 shrink-0" aria-hidden="true" />
                              )}
                              <span>{statusLabel}</span>
                            </span>
                          </td>
                          <td className="py-3.5 px-4 font-semibold text-white whitespace-nowrap">
                            {typeLabel}
                          </td>
                          <td className="py-3.5 px-4 text-slate-300 whitespace-nowrap">
                            {resolvePaymentMethod(tx)}
                          </td>
                          <td
                            data-testid={`tx-desktop-amount-${tx.id}`}
                            className={`py-3.5 px-4 text-right font-mono tabular-nums font-bold whitespace-nowrap ${
                              isPositive
                                ? 'text-[#00c853]'
                                : isNegative
                                  ? 'text-[#ff4b4b]'
                                  : 'text-slate-300'
                            }`}
                          >
                            {formatCurrency(signedAmount, true)}
                          </td>
                          <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-200 whitespace-nowrap">
                            {formatCurrency(tx.balanceAfter)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Clean Prev / Page / Next Bar */}
              <div className="px-4 py-3.5 border-t border-white/[0.08] bg-black/35 flex items-center justify-center gap-4">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="btn-3d-black h-9 px-3.5 rounded-lg inline-flex items-center gap-1.5 text-xs font-semibold text-slate-200 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Prev</span>
                </button>
                <span className="text-xs font-mono tabular-nums font-bold text-white">
                  {safePage} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="btn-3d-black h-9 px-3.5 rounded-lg inline-flex items-center gap-1.5 text-xs font-semibold text-slate-200 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  <span>Next</span>
                  <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
