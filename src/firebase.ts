import { initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  getAuth,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../firebase-applet-config.json';
import { canonicalizeEmail, isOwnerAdminEmail } from './shared/auth';
import { AUTHORIZED_ADMIN_EMAILS, BOOTSTRAPPED_ADMIN_EMAIL } from './shared/firestorePayload';
import {
  FirebasePopupAuthError,
  parseFirebaseGoogleAuthError,
} from './shared/firebaseAuthHelpers';

// Minimal Firebase Auth initialization strictly for Google Sign-In popup.
// All database persistence, trades, profiles, and realtime sync run on Supabase + local backup.
const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export function isVerifiedAdminGoogleUser(user: User | null): boolean {
  if (!user || user.isAnonymous || !user.emailVerified) return false;
  const email = user.email?.toLowerCase();
  return Boolean(
    isOwnerAdminEmail(user.email) ||
      (email &&
        AUTHORIZED_ADMIN_EMAILS.some(
          (allowed) => canonicalizeEmail(allowed) === canonicalizeEmail(email)
        ))
  );
}

export function subscribeFirebaseAdminAuth(
  cb: (state: { user: User | null; isAdmin: boolean }) => void
): () => void {
  return onAuthStateChanged(auth, (user) => {
    if (!user || user.isAnonymous || !user.emailVerified) {
      cb({ user: null, isAdmin: false });
      return;
    }
    cb({ user, isAdmin: isVerifiedAdminGoogleUser(user) });
  });
}

export async function signInAdminWithGoogle(): Promise<User> {
  let cred;
  try {
    cred = await signInWithPopup(auth, googleProvider);
  } catch (err) {
    const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
    const parsed = parseFirebaseGoogleAuthError(err, host, firebaseConfig.projectId);
    throw new FirebasePopupAuthError(parsed);
  }
  if (!isVerifiedAdminGoogleUser(cred.user)) {
    const signedEmail = cred.user.email ?? 'this Google account';
    await signOut(auth).catch(() => undefined);
    throw new Error(
      `${signedEmail} is not authorized as the owner admin (${BOOTSTRAPPED_ADMIN_EMAIL}). Please sign in with the owner Gmail account.`
    );
  }
  return cred.user;
}

export async function signOutAdminFirebase(): Promise<void> {
  await signOut(auth).catch(() => undefined);
}
