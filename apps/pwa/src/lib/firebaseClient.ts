// SPDX-License-Identifier: MIT
//
// Google sign-in settings, read from the environment. They used to come from
// firebase-applet-config.json, which is gitignored, so a fresh checkout could
// not compile. Without them the app still runs, but Google sign-in is off.

import { getApp, getApps, initializeApp } from 'firebase/app';
import { type Auth, getAuth } from 'firebase/auth';

// Each name is written out because Next.js only inlines literal references.
export const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY ?? '',
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN ?? '',
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ?? '',
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID ?? '',
  oAuthClientId: process.env.NEXT_PUBLIC_FIREBASE_OAUTH_CLIENT_ID ?? '',
};

/** The Firebase auth client, or null when Google sign-in is not set up. */
export function getFirebaseAuth(): Auth | null {
  if (!firebaseConfig.apiKey) return null;
  return getAuth(getApps().length === 0 ? initializeApp(firebaseConfig) : getApp());
}

/** For sign-in actions: explains what is missing instead of failing inside Firebase. */
export function requireFirebaseAuth(): Auth {
  const auth = getFirebaseAuth();
  if (!auth) {
    throw new Error('Google sign-in is not set up. Set the NEXT_PUBLIC_FIREBASE_* variables.');
  }
  return auth;
}
