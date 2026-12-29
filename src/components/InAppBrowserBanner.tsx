import React, { useMemo, useState } from 'react';
import { Check, Copy, ExternalLink, X } from 'lucide-react';
import {
  copyTextSafely,
  detectInAppBrowser,
  getSafeCurrentPageUrl,
} from '../shared/browserCompat';

export const InAppBrowserBanner: React.FC = () => {
  const browserInfo = useMemo(() => detectInAppBrowser(), []);
  const [dismissed, setDismissed] = useState(false);
  const [copied, setCopied] = useState(false);

  if (!browserInfo.isInApp || dismissed) {
    return null;
  }

  const handleCopyLink = async () => {
    const safeUrl = getSafeCurrentPageUrl();
    if (!safeUrl) return;
    const ok = await copyTextSafely(safeUrl);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    }
  };

  return (
    <div
      role="region"
      aria-label="Browser recommendation"
      data-testid="in-app-browser-banner"
      className="relative z-[120] w-full border-b border-emerald-500/25 bg-[#0d141c]/95 px-3 py-2 text-xs text-slate-200 backdrop-blur-md"
    >
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <ExternalLink className="h-3.5 w-3.5 shrink-0 text-emerald-400" aria-hidden="true" />
          <p className="truncate sm:whitespace-normal leading-snug">
            Opened in <strong className="font-semibold text-white">{browserInfo.label}</strong>. Log in with Email &amp; Password here, or copy the link for{' '}
            <strong className="font-semibold text-white">{browserInfo.recommendedBrowser}</strong> (needed for Google Sign-In).
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => void handleCopyLink()}
            data-testid="in-app-copy-link-btn"
            className="inline-flex items-center gap-1 rounded-md bg-emerald-500/20 px-2.5 py-1 text-[11px] font-semibold text-emerald-300 border border-emerald-500/35 hover:bg-emerald-500/30 cursor-pointer"
          >
            {copied ? (
              <>
                <Check className="h-3 w-3" aria-hidden="true" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3 w-3" aria-hidden="true" />
                <span>Copy Link</span>
              </>
            )}
          </button>
          <button
            type="button"
            onClick={() => setDismissed(true)}
            aria-label="Dismiss browser notice"
            className="rounded-md p-1 text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
};
