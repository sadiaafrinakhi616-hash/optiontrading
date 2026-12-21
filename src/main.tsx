import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import {ErrorBoundary} from './components/ErrorBoundary.tsx';
import './index.css';

function syncCanonicalSeoUrls(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const origin = window.location.origin;
  const canonicalUrl = `${origin}${window.location.pathname}`;
  const ogImageUrl = `${origin}/og-image.jpg`;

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

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);
