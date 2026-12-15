import { initializeApp } from 'firebase/app';
import { GoogleAuthProvider, getAuth, signInAnonymously, type User } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

const QUOTA_COOLDOWN_MS = 10 * 60 * 1000; // 10 minutes backoff when daily quota is reached
let firestoreQuotaPausedUntilMs = 0;

export function isFirestoreQuotaExceededError(error: unknown): boolean {
  const message =
    error instanceof Error
      ? `${error.name} ${error.message}`
      : typeof error === 'string'
      ? error
      : JSON.stringify(error ?? '');
  const lower = message.toLowerCase();
  return (
    lower.includes('quota exceeded') ||
    lower.includes('resource-exhausted') ||
    lower.includes('resource_exhausted') ||
    lower.includes('free daily')
  );
}

export function markFirestoreQuotaPaused(durationMs: number = QUOTA_COOLDOWN_MS): void {
  const until = Date.now() + Math.max(60_000, durationMs);
  if (until > firestoreQuotaPausedUntilMs) {
    firestoreQuotaPausedUntilMs = until;
  }
}

export function isFirestoreQuotaPaused(nowMs: number = Date.now()): boolean {
  return nowMs < firestoreQuotaPausedUntilMs;
}

export function resetFirestoreQuotaPauseForTests(): void {
  firestoreQuotaPausedUntilMs = 0;
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  if (isFirestoreQuotaExceededError(error)) {
    markFirestoreQuotaPaused();
  }
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

let connectionCheckPromise: Promise<boolean> | null = null;
let lastCloudConnectionStatus: boolean | null = null;
let anonymousAuthPromise: Promise<User | null> | null = null;
let anonymousAuthDisabled = false;

export async function ensureFirebaseAnonymousAuth(): Promise<User | null> {
  if (auth.currentUser) {
    return auth.currentUser;
  }
  if (anonymousAuthDisabled) {
    return null;
  }
  if (anonymousAuthPromise) {
    return anonymousAuthPromise;
  }

  anonymousAuthPromise = (async () => {
    try {
      const maybeReady = (auth as unknown as { authStateReady?: () => Promise<void> }).authStateReady;
      if (typeof maybeReady === 'function') {
        await Promise.race([
          maybeReady.call(auth).catch(() => undefined),
          new Promise<void>((resolve) => setTimeout(resolve, 2500)),
        ]);
      }
      if (auth.currentUser) {
        return auth.currentUser;
      }
      const cred = await signInAnonymously(auth);
      return cred.user;
    } catch (error) {
      const code =
        error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
          ? error.code
          : '';
      if (code === 'auth/operation-not-allowed' || code === 'auth/admin-restricted-operation') {
        anonymousAuthDisabled = true;
      }
      return null;
    } finally {
      anonymousAuthPromise = null;
    }
  })();

  return anonymousAuthPromise;
}

export function getCloudDatabaseInfo(): {
  configured: boolean;
  projectId: string;
  databaseId: string;
} {
  const projectId = typeof firebaseConfig?.projectId === 'string' ? firebaseConfig.projectId.trim() : '';
  const databaseId =
    typeof firebaseConfig?.firestoreDatabaseId === 'string'
      ? firebaseConfig.firestoreDatabaseId.trim()
      : '(default)';
  return {
    configured: projectId.length > 0 && databaseId.length > 0,
    projectId,
    databaseId,
  };
}

export function getLastCloudConnectionStatus(): boolean | null {
  return lastCloudConnectionStatus;
}

export function testConnection(force = false): Promise<boolean> {
  if (!force && connectionCheckPromise) return connectionCheckPromise;
  if (!force && isFirestoreQuotaPaused()) {
    return Promise.resolve(lastCloudConnectionStatus ?? false);
  }
  let run: Promise<boolean> | null = null;
  run = (async () => {
    try {
      await getDocFromServer(doc(db, 'test', 'connection'));
      lastCloudConnectionStatus = true;
      return true;
    } catch (error) {
      if (isFirestoreQuotaExceededError(error)) {
        markFirestoreQuotaPaused();
      }
      if (error instanceof Error && error.message.includes('the client is offline')) {
        console.error('Please check your Firebase configuration.');
      }
      if (run && connectionCheckPromise === run) {
        connectionCheckPromise = null;
      }
      if (lastCloudConnectionStatus === null) {
        lastCloudConnectionStatus = false;
      }
      return false;
    }
  })();
  connectionCheckPromise = run;
  return run;
}
