import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ADMIN_SESSION_IDLE_TTL_MS,
  ADMIN_SESSION_MAX_TTL_MS,
  checkAdminLoginRateLimit,
  clearAdminLoginFailures,
  getActiveAdminSessionCount,
  recordAdminLoginFailure,
  registerAdminSession,
  resetAllAdminLoginRateLimits,
  revokeAllAdminSessions,
  revokeAdminSession,
  validateAdminSession,
} from './adminSecurity.ts';
import { createAdminToken, revokeAdminToken, verifyAdminToken } from './platformStore.ts';

test('admin sessions enforce single active session, immediate revocation, idle timeout, and max TTL', () => {
  revokeAllAdminSessions();

  const t0 = 1_700_000_000_000;
  registerAdminSession('sid-1', t0, ADMIN_SESSION_MAX_TTL_MS);
  assert.equal(getActiveAdminSessionCount(), 1);
  assert.equal(validateAdminSession('sid-1', { nowMs: t0 + 1000 }), true);

  // Issuing a new admin session replaces older sessions immediately.
  registerAdminSession('sid-2', t0 + 2000, ADMIN_SESSION_MAX_TTL_MS);
  assert.equal(getActiveAdminSessionCount(), 1);
  assert.equal(validateAdminSession('sid-1', { nowMs: t0 + 3000 }), false);
  assert.equal(validateAdminSession('sid-2', { nowMs: t0 + 3000 }), true);

  // Activity keeps idle timer alive, while inactivity past idle TTL revokes session.
  const activeTouch = t0 + ADMIN_SESSION_IDLE_TTL_MS - 1000;
  assert.equal(validateAdminSession('sid-2', { touch: true, nowMs: activeTouch }), true);
  assert.equal(
    validateAdminSession('sid-2', { touch: false, nowMs: activeTouch + 30_000 }),
    true
  );
  assert.equal(
    validateAdminSession('sid-2', {
      touch: false,
      nowMs: activeTouch + ADMIN_SESSION_IDLE_TTL_MS + 1,
    }),
    false
  );

  // Absolute max TTL enforces hard ceiling even with continuous activity.
  registerAdminSession('sid-3', t0, 60_000);
  assert.equal(validateAdminSession('sid-3', { nowMs: t0 + 59_000 }), true);
  assert.equal(validateAdminSession('sid-3', { nowMs: t0 + 60_001 }), false);

  // Explicit revocation invalidates immediately.
  registerAdminSession('sid-4', t0, ADMIN_SESSION_MAX_TTL_MS);
  assert.equal(revokeAdminSession('sid-4'), true);
  assert.equal(validateAdminSession('sid-4', { nowMs: t0 + 500 }), false);

  revokeAllAdminSessions();
});

test('createAdminToken and revokeAdminToken invalidate server token state immediately', () => {
  revokeAllAdminSessions();
  const token = createAdminToken();
  assert.equal(verifyAdminToken(token), true);

  assert.equal(revokeAdminToken(token), true);
  assert.equal(verifyAdminToken(token), false);
  revokeAllAdminSessions();
});

test('admin login rate limiter locks out on 5th wrong passcode for 15 minutes and resets cleanly', () => {
  resetAllAdminLoginRateLimits();
  const client = '203.0.113.42';
  const t0 = 1_700_000_000_000;

  for (let i = 1; i <= 4; i++) {
    assert.equal(checkAdminLoginRateLimit(client, t0).allowed, true);
    const fail = recordAdminLoginFailure(client, t0 + i * 100);
    assert.equal(fail.locked, false);
    assert.equal(fail.attemptsRemaining, 5 - i);
  }

  const fifthFail = recordAdminLoginFailure(client, t0 + 500);
  assert.equal(fifthFail.locked, true);
  assert.equal(fifthFail.attemptsRemaining, 0);

  const blocked = checkAdminLoginRateLimit(client, t0 + 60_000);
  assert.equal(blocked.allowed, false);
  if (!blocked.allowed) {
    assert.ok(blocked.retryAfterSeconds > 800);
  }

  // Unlocks automatically after lockout window expires.
  const unlockedLater = checkAdminLoginRateLimit(client, t0 + 500 + 15 * 60 * 1000 + 1);
  assert.equal(unlockedLater.allowed, true);

  // Successful login resets failures cleanly.
  recordAdminLoginFailure(client, t0 + 2_000_000);
  clearAdminLoginFailures(client);
  assert.equal(recordAdminLoginFailure(client, t0 + 2_000_100).attemptsRemaining, 4);

  resetAllAdminLoginRateLimits();
});

test('hydrateCloudAdminPasscodeHash restores configured admin passcode on cold serverless instance', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const dirA = fs.mkdtempSync(path.join(os.tmpdir(), 'ot-admin-hash-a-'));
  const dirB = fs.mkdtempSync(path.join(os.tmpdir(), 'ot-admin-hash-b-'));
  const prevDir = process.env.OT_DATA_DIR;
  const prevPass = process.env.ADMIN_PASSCODE;
  delete process.env.ADMIN_PASSCODE;

  try {
    const platformStore = await import('./platformStore.ts');

    // Instance A claims initial passcode
    process.env.OT_DATA_DIR = dirA;
    platformStore.reloadPlatformDataFromDisk();
    assert.equal(platformStore.getAdminPasscodeStatus().configured, false);
    assert.equal(platformStore.claimInitialAdminPasscode('CloudSecret#2026'), true);
    const savedHash = platformStore.getAdminPasscodeHash();
    assert.ok(savedHash && savedHash.length >= 16);

    // Instance B boots with empty ephemeral disk -> initially unconfigured, then hydrated from cloud
    process.env.OT_DATA_DIR = dirB;
    platformStore.reloadPlatformDataFromDisk();
    assert.equal(platformStore.getAdminPasscodeStatus().configured, false);

    assert.equal(platformStore.hydrateCloudAdminPasscodeHash(savedHash), true);
    assert.equal(platformStore.getAdminPasscodeStatus().configured, true);
    assert.equal(platformStore.verifyAdminPasscode('CloudSecret#2026'), true);
    assert.equal(platformStore.verifyAdminPasscode('WrongPasscode!'), false);
    // Second claim must be blocked once hydrated
    assert.equal(platformStore.claimInitialAdminPasscode('HijackPass#2026'), false);
  } finally {
    if (prevDir === undefined) {
      delete process.env.OT_DATA_DIR;
    } else {
      process.env.OT_DATA_DIR = prevDir;
    }
    if (prevPass === undefined) {
      delete process.env.ADMIN_PASSCODE;
    } else {
      process.env.ADMIN_PASSCODE = prevPass;
    }
    fs.rmSync(dirA, { recursive: true, force: true });
    fs.rmSync(dirB, { recursive: true, force: true });
  }
});

test('HTTP /admin bootstrap, logout, cold disk wipe, Supabase hash restore, login, and export round-trip', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const http = await import('node:http');
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ot-admin-http-'));
  const prevDir = process.env.OT_DATA_DIR;
  const prevPass = process.env.ADMIN_PASSCODE;
  process.env.OT_DATA_DIR = tempDir;
  delete process.env.ADMIN_PASSCODE;

  try {
    const authStore = await import('./authStore.ts');
    const platformStore = await import('./platformStore.ts');
    const { createBrokerApp } = await import('./app.ts');
    authStore.reloadUsersFromDisk();
    platformStore.reloadPlatformDataFromDisk();

    const owner = authStore.createUser({
      fullName: 'Owner Admin',
      email: 'shifatfx86@gmail.com',
      password: 'OwnerLoginPass#2026',
      country: 'BD',
    });
    const userToken = authStore.createSessionToken(owner.id);

    const { app } = await createBrokerApp({ serverless: true });
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

    try {
      const addr = server.address();
      assert.ok(addr && typeof addr === 'object');
      const base = `http://127.0.0.1:${addr.port}`;
      const ownerHeaders = {
        'X-User-Authorization': `Bearer ${userToken}`,
        'X-Requested-With': 'XMLHttpRequest',
        'Content-Type': 'application/json',
      };

      const st1 = await fetch(`${base}/api/admin/status`, { headers: ownerHeaders });
      assert.equal(st1.status, 200);
      const st1Json = (await st1.json()) as { configured: boolean };
      assert.equal(st1Json.configured, false);

      const bootRes = await fetch(`${base}/api/admin/bootstrap`, {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({
          passcode: 'AdminSecret#2026',
          confirmPasscode: 'AdminSecret#2026',
        }),
      });
      assert.equal(bootRes.status, 201);
      const bootJson = (await bootRes.json()) as {
        adminToken: string;
        passcodeHash?: string;
      };
      assert.ok(bootJson.adminToken);
      assert.ok(bootJson.passcodeHash && platformStore.isValidScryptPasscodeHash(bootJson.passcodeHash));

      // Exiting /admin revokes only the session token, NOT configured passcode
      await fetch(`${base}/api/admin/logout`, {
        method: 'POST',
        headers: {
          ...ownerHeaders,
          Authorization: `Bearer ${bootJson.adminToken}`,
        },
      });
      const st2 = await fetch(`${base}/api/admin/status`, { headers: ownerHeaders });
      assert.equal(st2.status, 200);
      const st2Json = (await st2.json()) as { configured: boolean; authenticated: boolean };
      assert.equal(st2Json.configured, true);
      assert.equal(st2Json.authenticated, false);

      // Simulate fresh container disk wipe -> status initially unconfigured, then restored via Supabase hash
      fs.rmSync(path.join(tempDir, 'platform-data.json'), { force: true });
      fs.rmSync(path.join(tempDir, 'platform-data.json.bak'), { force: true });
      platformStore.reloadPlatformDataFromDisk();
      assert.equal(platformStore.getAdminPasscodeStatus().configured, false);

      const syncRes = await fetch(`${base}/api/admin/cloud-sync/security`, {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({ supabasePasscodeHash: bootJson.passcodeHash }),
      });
      assert.equal(syncRes.status, 200);
      const syncJson = (await syncRes.json()) as {
        configured: boolean;
        restoredFromCloud: boolean;
      };
      assert.equal(syncJson.configured, true);
      assert.equal(syncJson.restoredFromCloud, true);

      // Existing passcode unlocks immediately after restore; never asks to claim again
      const loginRes = await fetch(`${base}/api/admin/login`, {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({ passcode: 'AdminSecret#2026' }),
      });
      assert.equal(loginRes.status, 200);
      const loginJson = (await loginRes.json()) as { adminToken: string };
      assert.ok(loginJson.adminToken);

      const exportRes = await fetch(`${base}/api/admin/cloud-sync/export`, {
        headers: {
          ...ownerHeaders,
          Authorization: `Bearer ${loginJson.adminToken}`,
        },
      });
      assert.equal(exportRes.status, 200);
      const exportJson = (await exportRes.json()) as { adminPasscodeHash?: string };
      assert.equal(exportJson.adminPasscodeHash, bootJson.passcodeHash);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  } finally {
    if (prevDir === undefined) delete process.env.OT_DATA_DIR;
    else process.env.OT_DATA_DIR = prevDir;
    if (prevPass === undefined) delete process.env.ADMIN_PASSCODE;
    else process.env.ADMIN_PASSCODE = prevPass;
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

