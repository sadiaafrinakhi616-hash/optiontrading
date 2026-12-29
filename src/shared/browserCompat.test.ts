import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSafeHttpUrl,
  detectInAppBrowser,
  shouldSkipHeavyWebGl,
} from './browserCompat.ts';

test('detectInAppBrowser accurately identifies mobile in-app browsers vs normal browsers', () => {
  const messengerUa =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/21E219 [FBAN/MessengerForiOS;FBAV/450.0.0.29.109]';
  const messenger = detectInAppBrowser(messengerUa);
  assert.equal(messenger.isInApp, true);
  assert.equal(messenger.kind, 'messenger');
  assert.equal(messenger.label, 'Messenger');
  assert.equal(messenger.isIos, true);
  assert.equal(messenger.recommendedBrowser, 'Safari');
  assert.equal(shouldSkipHeavyWebGl(messengerUa), true);

  const fbUa =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 [FBAN/FBIOS;FBAV/440.0.0.0]';
  assert.equal(detectInAppBrowser(fbUa).kind, 'facebook');

  const igUa =
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.0.0 Mobile Safari/537.36 Instagram 310.0.0.0';
  const ig = detectInAppBrowser(igUa);
  assert.equal(ig.isInApp, true);
  assert.equal(ig.kind, 'instagram');
  assert.equal(ig.recommendedBrowser, 'Chrome');

  const androidWvUa =
    'Mozilla/5.0 (Linux; Android 13; SM-A536B Build/TP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/119.0.0.0 Mobile Safari/537.36';
  assert.equal(detectInAppBrowser(androidWvUa).kind, 'webview');

  const iosWebViewUa =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';
  assert.equal(detectInAppBrowser(iosWebViewUa).kind, 'webview');

  const safariUa =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';
  const safari = detectInAppBrowser(safariUa);
  assert.equal(safari.isInApp, false);
  assert.equal(safari.kind, null);
  assert.equal(shouldSkipHeavyWebGl(safariUa), false);

  const chromeUa =
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36';
  assert.equal(detectInAppBrowser(chromeUa).isInApp, false);
});

test('buildSafeHttpUrl allows valid http/https links and blocks invalid or custom schemes', () => {
  assert.equal(
    buildSafeHttpUrl('https://optiontrading-ly9p.vercel.app/'),
    'https://optiontrading-ly9p.vercel.app/'
  );
  assert.equal(
    buildSafeHttpUrl('http://localhost:3000/trade'),
    'http://localhost:3000/trade'
  );
  assert.equal(buildSafeHttpUrl('x-safari-https://optiontrading-ly9p.vercel.app/'), null);
  assert.equal(buildSafeHttpUrl('intent://optiontrading-ly9p.vercel.app/#Intent;end'), null);
  assert.equal(buildSafeHttpUrl('javascript:alert(1)'), null);
  assert.equal(buildSafeHttpUrl('data:text/html,<h1>hi</h1>'), null);
  assert.equal(buildSafeHttpUrl('https://optiontrading-ly9p.vercel.app/ bad path'), null);
  assert.equal(buildSafeHttpUrl('not-a-url'), null);
  assert.equal(buildSafeHttpUrl(''), null);
});
