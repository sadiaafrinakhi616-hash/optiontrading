import { canonicalizeEmail } from '../shared/auth.ts';
import {
  decodePendingTradesJson,
  encodePendingTradesJson,
  type CloudRestoredUserAccount,
} from '../shared/firestorePayload.ts';
import { roundUsd } from '../shared/quotexPersistence.ts';
import {
  ASSET_MAP,
  DEFAULT_ASSET_PAYOUTS,
  DEFAULT_OTC_CONTROLS,
  OTC_SYMBOLS,
  type AccountMode,
  type ActiveTrade,
  type AssetPayoutMap,
  type ClosedTrade,
  type CryptoDepositRequest,
  type CryptoWithdrawalRequest,
  type OtcControlMap,
  type WalletTransaction,
} from '../shared/trading.ts';

const REST_TIMEOUT_MS = 4500;

export function getServerSupabaseConfig(): { url: string; anonKey: string; configured: boolean } {
  const url = (
    process.env.SUPABASE_URL ||
    process.env.VITE_SUPABASE_URL ||
    ''
  )
    .trim()
    .replace(/\/+$/, '');
  const anonKey = (
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    ''
  ).trim();
  const validUrl = /^https?:\/\/[a-zA-Z0-9.-]+/.test(url);
  return {
    url,
    anonKey,
    configured: validUrl && anonKey.length >= 20,
  };
}

export function isServerSupabaseConfigured(): boolean {
  return getServerSupabaseConfig().configured;
}

async function supabaseRestFetch(
  pathAndQuery: string,
  init: RequestInit = {}
): Promise<Response | null> {
  const cfg = getServerSupabaseConfig();
  if (!cfg.configured) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REST_TIMEOUT_MS);
  try {
    const headers = new Headers(init.headers);
    headers.set('apikey', cfg.anonKey);
    headers.set('Authorization', `Bearer ${cfg.anonKey}`);
    if (!headers.has('Content-Type') && init.body) {
      headers.set('Content-Type', 'application/json');
    }
    return await fetch(`${cfg.url}/rest/v1/${pathAndQuery.replace(/^\/+/, '')}`, {
      ...init,
      headers,
      signal: controller.signal,
    });
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function toNum(val: unknown, fallback = 0): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function parseTimestampMs(val: unknown): number | undefined {
  if (typeof val === 'number' && Number.isFinite(val)) return Math.floor(val);
  if (typeof val === 'string' && val.trim()) {
    const asNum = Number(val);
    if (Number.isFinite(asNum)) return Math.floor(asNum);
    const parsed = Date.parse(val);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function normalizeEmail(email?: string | null): string | undefined {
  if (typeof email !== 'string' || !email.trim()) return undefined;
  const clean = email.trim().toLowerCase().slice(0, 160);
  return clean.includes('@') ? clean : undefined;
}

export function pickAuthoritativeProfileRowRest(
  rows: readonly Record<string, unknown>[]
): Record<string, unknown> | null {
  if (!Array.isArray(rows) || rows.length === 0) return null;
  if (rows.length === 1) return rows[0];

  const scored = rows.map((row) => {
    const wins = Math.max(0, Math.floor(toNum(row.wins, 0)));
    const losses = Math.max(0, Math.floor(toNum(row.losses, 0)));
    const tradeCount = wins + losses;
    const turnover = Math.max(0, toNum(row.total_turnover, 0));
    const liveBalance = Math.max(0, toNum(row.live_balance, 0));
    const kycVerified = row.kyc_status === 'VERIFIED';
    const pendingCount = Array.isArray(row.pending_live_trades)
      ? row.pending_live_trades.length
      : 0;
    const hasTrades = tradeCount > 0 || turnover > 0 ? 1 : 0;
    const hasActivity =
      hasTrades || liveBalance > 0 || kycVerified || pendingCount > 0 ? 1 : 0;
    const ledgerAt =
      Math.max(0, Math.floor(toNum(row.ledger_updated_at, 0))) ||
      parseTimestampMs(row.updated_at) ||
      0;
    const id = typeof row.id === 'string' ? row.id : '';
    return {
      row,
      hasActivity,
      hasTrades,
      tradeCount,
      kycScore: kycVerified ? 1 : 0,
      ledgerAt,
      liveBalance,
      id,
    };
  });

  scored.sort((a, b) => {
    if (b.hasActivity !== a.hasActivity) return b.hasActivity - a.hasActivity;
    if (b.hasTrades !== a.hasTrades) return b.hasTrades - a.hasTrades;
    if (Math.abs(b.tradeCount - a.tradeCount) >= 3) return b.tradeCount - a.tradeCount;
    if (b.ledgerAt !== a.ledgerAt) return b.ledgerAt - a.ledgerAt;
    if (b.tradeCount !== a.tradeCount) return b.tradeCount - a.tradeCount;
    if (b.liveBalance !== a.liveBalance) return b.liveBalance - a.liveBalance;
    if (b.kycScore !== a.kycScore) return b.kycScore - a.kycScore;
    return a.id.localeCompare(b.id);
  });

  return scored[0]?.row ?? rows[0];
}

export async function fetchAdminSecurityFromSupabaseRest(): Promise<{
  passcodeHash: string;
} | null> {
  try {
    const res = await supabaseRestFetch(
      'platform_settings?id=eq.default&select=admin_passcode_hash'
    );
    if (!res || !res.ok) return null;
    const rows = (await res.json().catch(() => null)) as Array<{
      admin_passcode_hash?: unknown;
    }> | null;
    if (!Array.isArray(rows) || rows.length === 0) return null;
    const hash = rows[0]?.admin_passcode_hash;
    if (typeof hash === 'string' && hash.trim().length >= 10) {
      return { passcodeHash: hash.trim() };
    }
    return null;
  } catch {
    return null;
  }
}

export async function saveAdminSecurityToSupabaseRest(
  passcodeHash: string
): Promise<'saved' | 'already_exists' | 'failed'> {
  if (!isServerSupabaseConfigured()) return 'failed';
  const cleanHash = passcodeHash.trim();
  if (cleanHash.length < 10) return 'failed';

  try {
    const checkRes = await supabaseRestFetch(
      'platform_settings?id=eq.default&select=id,admin_passcode_hash'
    );
    if (checkRes && checkRes.ok) {
      const rows = (await checkRes.json().catch(() => null)) as Array<{
        id?: unknown;
        admin_passcode_hash?: unknown;
      }> | null;
      if (Array.isArray(rows) && rows.length > 0) {
        const existingHash = rows[0]?.admin_passcode_hash;
        if (typeof existingHash === 'string' && existingHash.trim().length >= 10) {
          return 'already_exists';
        }
        const patchRes = await supabaseRestFetch('platform_settings?id=eq.default', {
          method: 'PATCH',
          headers: { Prefer: 'return=minimal' },
          body: JSON.stringify({
            admin_passcode_hash: cleanHash,
            updated_at: new Date().toISOString(),
          }),
        });
        return patchRes && patchRes.ok ? 'saved' : 'failed';
      }
    }

    const insertRes = await supabaseRestFetch('platform_settings?on_conflict=id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({
        id: 'default',
        admin_passcode_hash: cleanHash,
        updated_at: new Date().toISOString(),
      }),
    });
    return insertRes && insertRes.ok ? 'saved' : 'failed';
  } catch {
    return 'failed';
  }
}

export async function fetchPlatformSettingsFromSupabaseRest(): Promise<{
  payouts?: AssetPayoutMap;
  otcControls?: OtcControlMap;
  settingsUpdatedAt?: number;
} | null> {
  try {
    const res = await supabaseRestFetch(
      'platform_settings?id=eq.default&select=payouts,otc_controls,settings_updated_at'
    );
    if (!res || !res.ok) return null;
    const rows = (await res.json().catch(() => null)) as Array<Record<string, unknown>> | null;
    if (!Array.isArray(rows) || rows.length === 0) return null;
    const raw = rows[0];
    const normalizedOtcControls =
      raw.otc_controls && typeof raw.otc_controls === 'object'
        ? (Object.fromEntries(
            OTC_SYMBOLS.map((sym) => {
              const rawEntry = (raw.otc_controls as Record<string, unknown>)[sym];
              const entry =
                rawEntry && typeof rawEntry === 'object'
                  ? (rawEntry as Partial<OtcControlMap[typeof sym]>)
                  : {};
              return [
                sym,
                {
                  ...DEFAULT_OTC_CONTROLS[sym],
                  ...entry,
                  symbol: sym,
                  srtrMode: typeof entry.srtrMode === 'boolean' ? entry.srtrMode : false,
                },
              ];
            })
          ) as OtcControlMap)
        : undefined;
    return {
      payouts:
        raw.payouts && typeof raw.payouts === 'object'
          ? { ...DEFAULT_ASSET_PAYOUTS, ...(raw.payouts as AssetPayoutMap) }
          : undefined,
      otcControls: normalizedOtcControls,
      settingsUpdatedAt: toNum(raw.settings_updated_at, 0) || undefined,
    };
  } catch {
    return null;
  }
}

function encodeInFilter(values: readonly string[]): string {
  return values
    .map((v) => `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`)
    .join(',');
}

export interface SupabaseServerHydratedUserSnapshot {
  account: CloudRestoredUserAccount;
  wins: number;
  losses: number;
  totalTurnover: number;
  pendingLiveTrades: ActiveTrade[];
  liveClosedTrades: ClosedTrade[];
  deposits: CryptoDepositRequest[];
  withdrawals: CryptoWithdrawalRequest[];
  transactions: WalletTransaction[];
}

export async function fetchUserProfileAndTradesFromSupabaseRest(
  uid?: string | null,
  email?: string | null
): Promise<SupabaseServerHydratedUserSnapshot | null> {
  if (!isServerSupabaseConfigured()) return null;
  const cleanId = typeof uid === 'string' ? uid.trim() : '';
  const cleanEmail = normalizeEmail(email);
  const canonEmail = cleanEmail ? canonicalizeEmail(cleanEmail) : '';
  if (!cleanId && !cleanEmail) return null;

  try {
    const byId = new Map<string, Record<string, unknown>>();
    const queries: Array<Promise<Response | null>> = [];
    if (cleanId) {
      queries.push(
        supabaseRestFetch(`profiles?id=eq.${encodeURIComponent(cleanId)}&select=*&limit=5`)
      );
    }
    if (cleanEmail) {
      const candidates = Array.from(new Set([cleanEmail, canonEmail].filter(Boolean)));
      queries.push(
        supabaseRestFetch(
          `profiles?email=in.(${encodeURIComponent(encodeInFilter(candidates))})&select=*&limit=10`
        )
      );
    }

    const responses = await Promise.all(queries);
    for (const res of responses) {
      if (!res || !res.ok) continue;
      const rows = (await res.json().catch(() => null)) as Record<string, unknown>[] | null;
      if (Array.isArray(rows)) {
        for (const r of rows) {
          const id = typeof r.id === 'string' ? r.id.trim() : '';
          if (id) byId.set(id, r);
        }
      }
    }

    if (canonEmail && canonEmail.endsWith('@gmail.com') && byId.size <= (cleanId ? 1 : 0)) {
      const gmailRes = await supabaseRestFetch(
        `profiles?email=ilike.*%40gmail.com&select=*&limit=250`
      );
      if (gmailRes && gmailRes.ok) {
        const gmailRows = (await gmailRes.json().catch(() => null)) as
          | Record<string, unknown>[]
          | null;
        if (Array.isArray(gmailRows)) {
          for (const r of gmailRows) {
            const rowEmail = normalizeEmail(r.email as string | undefined);
            const id = typeof r.id === 'string' ? r.id.trim() : '';
            if (id && rowEmail && canonicalizeEmail(rowEmail) === canonEmail) {
              byId.set(id, r);
            }
          }
        }
      }
    }

    const allRows = Array.from(byId.values());
    const primary = pickAuthoritativeProfileRowRest(allRows);
    if (!primary) return null;

    const primaryId = typeof primary.id === 'string' ? primary.id.trim() : '';
    const primaryEmail = normalizeEmail(primary.email as string | undefined) || cleanEmail || '';
    if (!primaryId || !primaryEmail) return null;

    const allIds = Array.from(
      new Set(
        [cleanId, ...allRows.map((r) => (typeof r.id === 'string' ? r.id.trim() : ''))].filter(
          Boolean
        )
      )
    );
    const allEmails = Array.from(
      new Set(
        [
          cleanEmail,
          canonEmail,
          ...allRows.map((r) => normalizeEmail(r.email as string | undefined)),
        ].filter((e): e is string => Boolean(e))
      )
    );

    const tradeOrParts: string[] = [];
    if (allIds.length > 0) tradeOrParts.push(`user_id.in.(${encodeInFilter(allIds)})`);
    if (allEmails.length > 0) tradeOrParts.push(`email.in.(${encodeInFilter(allEmails)})`);

    const walletOrParts: string[] = [];
    if (allIds.length > 0) walletOrParts.push(`user_id.in.(${encodeInFilter(allIds)})`);
    if (allEmails.length > 0) walletOrParts.push(`user_email.in.(${encodeInFilter(allEmails)})`);

    const [tradesRes, walletRes] = await Promise.all([
      tradeOrParts.length > 0
        ? supabaseRestFetch(
            `trades?or=${encodeURIComponent(`(${tradeOrParts.join(',')})`)}&select=*&order=settled_at.desc&limit=500`
          )
        : Promise.resolve(null),
      walletOrParts.length > 0
        ? supabaseRestFetch(
            `wallet_requests?or=${encodeURIComponent(`(${walletOrParts.join(',')})`)}&select=*&order=created_at_ms.desc&limit=200`
          )
        : Promise.resolve(null),
    ]);

    const liveClosedTrades: ClosedTrade[] = [];
    const closedIds = new Set<string>();
    if (tradesRes && tradesRes.ok) {
      const tradeRows = (await tradesRes.json().catch(() => null)) as
        | Record<string, unknown>[]
        | null;
      if (Array.isArray(tradeRows)) {
        for (const row of tradeRows) {
          const id = typeof row.id === 'string' ? row.id.trim() : '';
          const amount = roundUsd(toNum(row.amount, 0));
          const entryPrice = toNum(row.entry_price, 0);
          const exitPrice = toNum(row.exit_price, 0);
          if (!id || amount <= 0 || entryPrice <= 0 || exitPrice <= 0) continue;
          closedIds.add(id);
          const settledAt = parseTimestampMs(row.settled_at) ?? Date.now();
          const openedAt = parseTimestampMs(row.opened_at) ?? Math.max(0, settledAt - 60_000);
          const expiresAt = parseTimestampMs(row.expires_at) ?? settledAt;
          const durationSeconds = Math.max(
            30,
            Math.round((expiresAt - openedAt) / 1000)
          ) as ClosedTrade['durationSeconds'];
          const rawSym = typeof row.symbol === 'string' ? row.symbol.trim() : '';
          const symbol =
            rawSym && rawSym in ASSET_MAP
              ? (rawSym as ClosedTrade['symbol'])
              : 'EURUSD_OTC';
          const outcome: ClosedTrade['outcome'] =
            row.result === 'WIN' ? 'WON' : row.result === 'LOSS' ? 'LOST' : 'TIE';
          const pnl = roundUsd(toNum(row.pnl, 0));
          const totalReturn =
            outcome === 'WON' ? roundUsd(amount + pnl) : outcome === 'TIE' ? roundUsd(amount) : 0;

          liveClosedTrades.push({
            id,
            symbol,
            pair:
              typeof row.pair === 'string' && row.pair.trim()
                ? row.pair.trim()
                : 'EUR/USD (OTC)',
            direction: row.direction === 'SELL' ? 'DOWN' : 'UP',
            amount,
            payoutPercent: Math.round(toNum(row.payout_percent, 85)),
            entryPrice,
            openedAt,
            expiresAt,
            durationSeconds,
            closePrice: exitPrice,
            settledAt,
            outcome,
            profitLoss: pnl,
            totalReturn,
          });
        }
      }
    }
    liveClosedTrades.sort((a, b) => b.settledAt - a.settledAt);

    const liveBalance = roundUsd(Math.max(0, toNum(primary.live_balance, 0)));
    const demoBalance = roundUsd(Math.max(0, toNum(primary.demo_balance, 10000)));
    const activeMode: AccountMode = primary.active_mode === 'LIVE' ? 'LIVE' : 'DEMO';
    const ledgerUpdatedAt =
      Math.max(0, Math.floor(toNum(primary.ledger_updated_at, 0))) ||
      parseTimestampMs(primary.updated_at) ||
      0;
    const fullName =
      typeof primary.display_name === 'string' && primary.display_name.trim()
        ? primary.display_name.trim().slice(0, 80)
        : primaryEmail.split('@')[0] || 'Trader';
    const depositedMethodIds = Array.isArray(primary.deposited_method_ids)
      ? primary.deposited_method_ids.filter(
          (m): m is string => typeof m === 'string' && m.trim().length > 0
        )
      : [];

    let pendingRaw: ActiveTrade[] = [];
    if (Array.isArray(primary.pending_live_trades)) {
      pendingRaw = decodePendingTradesJson(JSON.stringify(primary.pending_live_trades));
    } else if (typeof primary.pending_live_trades === 'string') {
      pendingRaw = decodePendingTradesJson(primary.pending_live_trades);
    }
    const pendingLiveTrades = pendingRaw
      .filter((t) => !closedIds.has(t.id))
      .map((t) => ({ ...t, stakeDeducted: true }));

    const deposits: CryptoDepositRequest[] = [];
    const withdrawals: CryptoWithdrawalRequest[] = [];
    const transactions: WalletTransaction[] = [];

    if (walletRes && walletRes.ok) {
      const walletRows = (await walletRes.json().catch(() => null)) as
        | Record<string, unknown>[]
        | null;
      if (Array.isArray(walletRows)) {
        for (const row of walletRows) {
          const id = typeof row.id === 'string' ? row.id.trim() : '';
          const userId = typeof row.user_id === 'string' ? row.user_id.trim() : primaryId;
          const userEmail = normalizeEmail(row.user_email as string | undefined) || primaryEmail;
          if (!id) continue;
          const kind = row.request_kind === 'WITHDRAWAL' ? 'WITHDRAWAL' : 'DEPOSIT';
          const status =
            row.status === 'APPROVED' || row.status === 'REJECTED' ? row.status : 'PENDING';
          const network =
            typeof row.network === 'string' && row.network.trim() ? row.network.trim() : 'Crypto';
          const amount = roundUsd(Math.max(0, toNum(row.amount, 0)));
          const createdAt = parseTimestampMs(row.created_at_ms) ?? Date.now();
          const reviewedAt = parseTimestampMs(row.reviewed_at_ms);
          const reviewNote = typeof row.review_note === 'string' ? row.review_note : undefined;
          const userName =
            typeof row.user_name === 'string' && row.user_name.trim()
              ? row.user_name.trim()
              : fullName;
          const methodId = typeof row.method_id === 'string' ? row.method_id : 'usdt_trc20';
          const addr =
            typeof row.address_or_wallet === 'string' ? row.address_or_wallet : '';
          const txHash = typeof row.tx_hash === 'string' ? row.tx_hash : '';
          if (kind === 'DEPOSIT') {
            deposits.push({
              id,
              userId,
              userName,
              userEmail,
              methodId,
              network,
              walletAddress: addr,
              amount,
              txHash,
              promoCode: typeof row.promo_code === 'string' ? row.promo_code : undefined,
              bonusPercent:
                row.bonus_percent !== null && row.bonus_percent !== undefined
                  ? toNum(row.bonus_percent, 0)
                  : undefined,
              bonusAmount:
                row.bonus_amount !== null && row.bonus_amount !== undefined
                  ? toNum(row.bonus_amount, 0)
                  : undefined,
              status,
              createdAt,
              reviewedAt,
              reviewNote,
            });
            transactions.push({
              id: `tx_${id}`,
              type: 'DEPOSIT',
              amount,
              balanceAfter: liveBalance,
              methodOrAsset: network,
              status:
                status === 'APPROVED' ? 'COMPLETED' : status === 'REJECTED' ? 'REJECTED' : 'PENDING',
              timestamp: reviewedAt ?? createdAt,
              note:
                status === 'APPROVED'
                  ? `Approved ${network} deposit · TxID ${txHash || id}`
                  : status === 'REJECTED'
                    ? reviewNote || `Deposit rejected · TxID ${txHash || id}`
                    : `Pending verification · TxID ${txHash || id}`,
              txHash,
              network,
              requestId: id,
            });
          } else {
            withdrawals.push({
              id,
              userId,
              userName,
              userEmail,
              methodId,
              network,
              destinationAddress: addr,
              amount,
              status,
              createdAt,
              reviewedAt,
              reviewNote,
            });
            transactions.push({
              id: `tx_${id}`,
              type: 'WITHDRAWAL',
              amount,
              balanceAfter: liveBalance,
              methodOrAsset: network,
              status:
                status === 'APPROVED' ? 'COMPLETED' : status === 'REJECTED' ? 'REJECTED' : 'PENDING',
              timestamp: reviewedAt ?? createdAt,
              note:
                status === 'APPROVED'
                  ? `Approved ${network} withdrawal · ${addr}`
                  : status === 'REJECTED'
                    ? reviewNote || 'Withdrawal rejected & refunded'
                    : `Pending payout to ${addr}`,
              network,
              requestId: id,
            });
          }
        }
      }
    }

    return {
      account: {
        uid: primaryId,
        email: primaryEmail,
        fullName,
        demoBalance,
        liveBalance,
        activeMode,
        ledgerUpdatedAt,
        depositedMethodIds,
        ...(pendingLiveTrades.length > 0
          ? { pendingLiveTradesJson: encodePendingTradesJson(pendingLiveTrades) }
          : {}),
      },
      wins: Math.max(0, Math.floor(toNum(primary.wins, 0))),
      losses: Math.max(0, Math.floor(toNum(primary.losses, 0))),
      totalTurnover: roundUsd(Math.max(0, toNum(primary.total_turnover, 0))),
      pendingLiveTrades,
      liveClosedTrades,
      deposits,
      withdrawals,
      transactions,
    };
  } catch {
    return null;
  }
}
