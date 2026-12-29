export type InAppBrowserKind =
  | 'messenger'
  | 'facebook'
  | 'instagram'
  | 'whatsapp'
  | 'tiktok'
  | 'line'
  | 'telegram'
  | 'snapchat'
  | 'twitter'
  | 'webview'
  | null;

export interface InAppBrowserInfo {
  isInApp: boolean;
  kind: InAppBrowserKind;
  label: string;
  isIos: boolean;
  isAndroid: boolean;
  recommendedBrowser: 'Safari' | 'Chrome' | 'your browser';
}

export function detectInAppBrowser(userAgent?: string): InAppBrowserInfo {
  const ua =
    typeof userAgent === 'string'
      ? userAgent
      : typeof navigator !== 'undefined'
        ? navigator.userAgent || ''
        : '';

  const isIos = /iPhone|iPad|iPod/i.test(ua);
  const isAndroid = /Android/i.test(ua);
  const recommendedBrowser: InAppBrowserInfo['recommendedBrowser'] = isIos
    ? 'Safari'
    : isAndroid
      ? 'Chrome'
      : 'your browser';

  let kind: InAppBrowserKind = null;
  let label = '';

  if (/FBAN\/Messenger|FB_IAB\/MESSENGER|Messenger/i.test(ua) || /\bOrca-Android\b/i.test(ua)) {
    kind = 'messenger';
    label = 'Messenger';
  } else if (/FBAN|FBAV|FB_IAB|FBIOS|FB4A/i.test(ua)) {
    kind = 'facebook';
    label = 'Facebook';
  } else if (/Instagram/i.test(ua)) {
    kind = 'instagram';
    label = 'Instagram';
  } else if (/WhatsApp/i.test(ua)) {
    kind = 'whatsapp';
    label = 'WhatsApp';
  } else if (/BytedanceWebview|musical_ly|TikTok/i.test(ua)) {
    kind = 'tiktok';
    label = 'TikTok';
  } else if (/\bLine\//i.test(ua)) {
    kind = 'line';
    label = 'LINE';
  } else if (/Telegram/i.test(ua)) {
    kind = 'telegram';
    label = 'Telegram';
  } else if (/Snapchat/i.test(ua)) {
    kind = 'snapchat';
    label = 'Snapchat';
  } else if (/Twitter|X-App/i.test(ua)) {
    kind = 'twitter';
    label = 'X';
  } else if (isAndroid && /;\s*wv\)/i.test(ua)) {
    kind = 'webview';
    label = 'in-app browser';
  } else if (isIos && /AppleWebKit/i.test(ua) && !/Safari\//i.test(ua) && !/CriOS|FxiOS|EdgiOS/i.test(ua)) {
    kind = 'webview';
    label = 'in-app browser';
  }

  return {
    isInApp: kind !== null,
    kind,
    label,
    isIos,
    isAndroid,
    recommendedBrowser,
  };
}

/**
 * Strictly validates an HTTP/HTTPS URL to prevent malformed addresses or
 * unsupported custom schemes (e.g. x-safari-https://, intent://, javascript:).
 */
export function buildSafeHttpUrl(rawUrl?: string | null): string | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  // Reject control characters and raw whitespace inside URL strings
  if (/[\u0000-\u001f\u007f\s]/.test(trimmed)) return null;

  try {
    const parsed = new URL(trimmed);
    const proto = parsed.protocol.toLowerCase();
    if (proto !== 'https:' && proto !== 'http:') {
      return null;
    }
    if (!parsed.hostname || parsed.hostname.includes('..')) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function getSafeCurrentPageUrl(): string | null {
  if (typeof window === 'undefined' || !window.location) return null;
  return buildSafeHttpUrl(window.location.href);
}

/**
 * Skips heavy 3D WebGL backgrounds inside restricted mobile in-app WebViews
 * (Facebook, Messenger, Instagram, WhatsApp, TikTok, etc.) where shader
 * compilation can stall or crash the tab to a blank white screen.
 */
export function shouldSkipHeavyWebGl(userAgent?: string): boolean {
  return detectInAppBrowser(userAgent).isInApp;
}

/**
 * Copies plain text using Clipboard API when available, falling back to an
 * off-screen textarea for restricted mobile in-app WebViews.
 */
export async function copyTextSafely(text: string): Promise<boolean> {
  if (!text) return false;
  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to legacy textarea copy
    }
  }
  if (typeof document === 'undefined' || !document.body) {
    return false;
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    const ok = typeof document.execCommand === 'function' ? document.execCommand('copy') : false;
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}
