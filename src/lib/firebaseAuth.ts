import { initializeApp, getApps } from 'firebase/app';
import {
  getAuth,
  signInWithPopup,
  GoogleAuthProvider,
  onAuthStateChanged,
  type User as FirebaseUser,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApps()[0];
const auth = getAuth(app);

export const FIREBASE_PROJECT_ID = firebaseConfig.projectId;
export const FIREBASE_AUTH_DOMAIN = firebaseConfig.authDomain;
export const GOOGLE_CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.events';

// Strictly in-memory OAuth access token cache (never written to localStorage/sessionStorage)
let cachedAccessToken: string | null = null;
let isSigningIn = false;

export function getGoogleAccessToken(): string | null {
  return cachedAccessToken;
}

export function clearGoogleAccessToken(): void {
  cachedAccessToken = null;
}

export function subscribeFirebaseAuth(onSignedOut: () => void): () => void {
  return onAuthStateChanged(auth, (user: FirebaseUser | null) => {
    if (!user && !isSigningIn) {
      cachedAccessToken = null;
      onSignedOut();
    }
  });
}

function buildBasicProvider(): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  return provider;
}

function buildCalendarProvider(): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  provider.addScope(GOOGLE_CALENDAR_SCOPE);
  provider.setCustomParameters({ prompt: 'consent select_account' });
  return provider;
}

export function isOAuthAccessDeniedError(err: unknown): boolean {
  const raw = err instanceof Error ? err.message : String(err || '');
  const code = (err as { code?: string })?.code || '';
  return /access_denied|403|not completed the google verification|only be accessed by developer-approved testers/i.test(
    `${code} ${raw}`
  );
}

export function formatFirebaseAuthError(err: unknown): string {
  const code = (err as { code?: string })?.code || '';
  const rawMessage = err instanceof Error ? err.message : String(err || '');

  if (isOAuthAccessDeniedError(err)) {
    return (
      `Google returned Error 403 (access_denied) for project "${FIREBASE_AUTH_DOMAIN}". ` +
      'This OAuth app is currently in Testing mode, so only accounts listed under Audience → Test users in Google Cloud Console can sign in with Google. ' +
      'Add your Google account as a test user (or publish the consent screen for public use), or sign in immediately using email and password below.'
    );
  }

  switch (code) {
    case 'auth/popup-blocked':
      return 'Pop-up was blocked by your browser. Allow pop-ups for this site and try again, or use email and password.';
    case 'auth/popup-closed-by-user':
      return 'Google sign-in window was closed before completing authentication. If Google showed Error 403 (access_denied) inside the popup, add your account under Audience → Test users in Google Cloud Console, or use email and password below.';
    case 'auth/cancelled-popup-request':
      return 'Another sign-in popup was already open. Please try clicking Sign in with Google again.';
    case 'auth/unauthorized-domain':
      return (
        `This domain (${window.location.hostname}) is not authorized in Firebase Authentication for project "${FIREBASE_PROJECT_ID}". ` +
        'Add this domain under Firebase Console → Authentication → Settings → Authorized domains.'
      );
    case 'auth/operation-not-allowed':
      return (
        `Google Sign-In provider is not enabled in Firebase Authentication for project "${FIREBASE_PROJECT_ID}". ` +
        'Enable it under Firebase Console → Authentication → Sign-in method → Google.'
      );
    case 'auth/network-request-failed':
      return 'Network error while contacting Google. Check your connection and try again.';
    case 'auth/account-exists-with-different-credential':
      return 'An account already exists with this email using a different sign-in method. Please sign in with email and password.';
    default:
      if (/unauthorized-domain/i.test(rawMessage)) {
        return `This domain (${window.location.hostname}) must be added to Authorized domains in Firebase Authentication.`;
      }
      return rawMessage || 'Google sign-in failed. Please try again or use email and password.';
  }
}

// Standard Google Sign-In (openid, email, profile only — does not force Calendar consent upfront)
export async function signInWithGoogleBasic(): Promise<{
  firebaseUser: FirebaseUser;
  accessToken: string;
}> {
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, buildBasicProvider());
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Could not obtain a Google sign-in token. Please try again.');
    }
    return {
      firebaseUser: result.user,
      accessToken: credential.accessToken,
    };
  } catch (err) {
    throw new Error(formatFirebaseAuthError(err));
  } finally {
    isSigningIn = false;
  }
}

// Explicit Google Calendar connection flow requesting calendar.events scope
export async function signInWithGoogleCalendar(): Promise<{
  firebaseUser: FirebaseUser;
  accessToken: string;
}> {
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, buildCalendarProvider());
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error(
        'Could not obtain a Google Calendar access token. Please allow calendar access and try again.'
      );
    }
    cachedAccessToken = credential.accessToken;
    return {
      firebaseUser: result.user,
      accessToken: credential.accessToken,
    };
  } catch (err) {
    throw new Error(formatFirebaseAuthError(err));
  } finally {
    isSigningIn = false;
  }
}

export async function signOutFirebase(): Promise<void> {
  cachedAccessToken = null;
  try {
    await auth.signOut();
  } catch {
    // ignore signOut errors if not signed in via Firebase
  }
}
