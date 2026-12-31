import express from 'express';
import path from 'node:path';
import dotenv from 'dotenv';
import { createBrokerApp } from './src/server/app.ts';
import { flushOtcMarketsToDisk } from './src/server/marketEngine.ts';
import { stopRealForexStream } from './src/server/realForexEngine.ts';

dotenv.config();

const PORT = Number(process.env.PORT) || 3000;

async function startServer() {
  const {
    app,
    stepMarketsOnly,
    settleTradesOnly,
    pollExternalOtc,
    pollRealForex,
    refreshFxAnchors,
  } = await createBrokerApp({ serverless: false });

  const timers = [
    setInterval(() => {
      try {
        stepMarketsOnly();
      } catch (err) {
        console.error('stepMarketsOnly error:', err);
      }
    }, 240),
    setInterval(() => {
      void pollExternalOtc().catch(() => {});
    }, 1500),
    setInterval(() => {
      void pollRealForex().catch(() => {});
    }, 1200),
    setInterval(() => {
      void settleTradesOnly().catch(() => {});
    }, 1000),
    setInterval(() => {
      void refreshFxAnchors().catch(() => {});
    }, 5 * 60_000),
  ];

  const resolveSiteBaseUrl = (req: express.Request): string => {
    const envUrl = process.env.APP_URL?.trim();
    if (envUrl) {
      return envUrl.replace(/\/+$/, '');
    }
    const proto = (req.get('x-forwarded-proto') || req.protocol || 'https').split(',')[0].trim();
    const host = (req.get('x-forwarded-host') || req.get('host') || 'zentramarket.vercel.app')
      .split(',')[0]
      .trim();
    return `${proto}://${host}`.replace(/\/+$/, '');
  };

  app.get('/robots.txt', (req, res) => {
    const baseUrl = resolveSiteBaseUrl(req);
    res
      .type('text/plain')
      .send(`User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /admin\n\nSitemap: ${baseUrl}/sitemap.xml\n`);
  });

  app.get('/sitemap.xml', (req, res) => {
    const baseUrl = resolveSiteBaseUrl(req);
    const today = new Date().toISOString().slice(0, 10);
    res.type('application/xml').send(
      `<?xml version="1.0" encoding="UTF-8"?>\n` +
        `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
        `  <url>\n` +
        `    <loc>${baseUrl}/</loc>\n` +
        `    <lastmod>${today}</lastmod>\n` +
        `    <changefreq>daily</changefreq>\n` +
        `    <priority>1.0</priority>\n` +
        `  </url>\n` +
        `  <url>\n` +
        `    <loc>${baseUrl}/about.html</loc>\n` +
        `    <lastmod>${today}</lastmod>\n` +
        `    <changefreq>weekly</changefreq>\n` +
        `    <priority>0.8</priority>\n` +
        `  </url>\n` +
        `  <url>\n` +
        `    <loc>${baseUrl}/faq.html</loc>\n` +
        `    <lastmod>${today}</lastmod>\n` +
        `    <changefreq>weekly</changefreq>\n` +
        `    <priority>0.8</priority>\n` +
        `  </url>\n` +
        `</urlset>\n`
    );
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(
      '/assets',
      express.static(path.join(distDir, 'assets'), {
        maxAge: '365d',
        immutable: true,
        index: false,
      })
    );
    app.use(
      express.static(distDir, {
        maxAge: '1h',
        setHeaders: (res, filePath) => {
          if (filePath.endsWith(`${path.sep}index.html`)) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Zentra Market server listening on http://localhost:${PORT}`);
  });

  const handleShutdown = () => {
    for (const timer of timers) clearInterval(timer);
    stopRealForexStream();
    flushOtcMarketsToDisk();
    server.closeAllConnections?.();
    server.close(() => process.exit(0));
  };
  process.once('SIGINT', handleShutdown);
  process.once('SIGTERM', handleShutdown);
}

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled promise rejection:', reason);
});

startServer().catch((err) => {
  console.error('Failed to start Zentra Market server:', err);
  process.exit(1);
});
