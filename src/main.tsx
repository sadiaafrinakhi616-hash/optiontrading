import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import {ErrorBoundary} from './components/ErrorBoundary.tsx';
import {buildSafeHttpUrl} from './shared/browserCompat.ts';
import './index.css';

declare global {
  interface Window {
    __ZM_APP_MOUNTED?: boolean;
  }
}

function syncCanonicalSeoUrls(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const origin = buildSafeHttpUrl(window.location.origin)?.replace(/\/+$/, '');
  if (!origin) return;
  const canonicalUrl = buildSafeHttpUrl(`${origin}${window.location.pathname}`) ?? `${origin}/`;
  const ogImageUrl = buildSafeHttpUrl(`${origin}/og-image.jpg`) ?? `${origin}/og-image.jpg`;

  const canonicalLink = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (canonicalLink) {
    canonicalLink.href = canonicalUrl;
  }
  const ogUrlMeta = document.querySelector<HTMLMetaElement>('meta[property="og:url"]');
  if (ogUrlMeta) {
    ogUrlMeta.content = canonicalUrl;
  }
  const ogImageMeta = document.querySelector<HTMLMetaElement>('meta[property="og:image"]');
  if (ogImageMeta) {
    ogImageMeta.content = ogImageUrl;
  }
  const twitterImageMeta = document.querySelector<HTMLMetaElement>('meta[name="twitter:image"]');
  if (twitterImageMeta) {
    twitterImageMeta.content = ogImageUrl;
  }
}

syncCanonicalSeoUrls();

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  );
  window.__ZM_APP_MOUNTED = true;
}
