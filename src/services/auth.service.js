// ================================================
// SALDO FÁCIL — Authentication Service
// ================================================

import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  sendPasswordResetEmail,
  updateProfile,
  onAuthStateChanged
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';

import {
  doc,
  setDoc,
  getDoc,
  serverTimestamp
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

import { auth, db, googleProvider } from '../firebase/config.js';

const DEFAULT_PLAN_STATUS = 'pending';
const DEFAULT_PLAN_TYPE = 'premium_lifetime';

function buildUserProfile(name, email) {
  return {
    name,
    email,
    avatarEmoji: '🧑',
    avatarGender: 'neutral',
    avatarSkinTone: 'medium',
    avatarHairColor: 'brown',
    avatarHairSize: 'medium',
    planStatus: DEFAULT_PLAN_STATUS,
    planType: DEFAULT_PLAN_TYPE,
    accessUntil: null,
    paymentProvider: 'manual_payment_link',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  };
}

export function getNormalizedPlanStatus(profile) {
  if (!profile) return DEFAULT_PLAN_STATUS;
  return profile.planStatus || 'active';
}

function normalizeDate(value) {
  if (!value) return null;
  if (typeof value.toDate === 'function') return value.toDate();
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function hasActiveAccess(profile) {
  if (getNormalizedPlanStatus(profile) !== 'active') return false;
  const accessUntil = normalizeDate(profile?.accessUntil);
  if (!accessUntil) return true;
  return accessUntil.getTime() > Date.now();
}

export async function getUserProfile(uid) {
  const snap = await getDoc(doc(db, 'users', uid));
  return snap.exists() ? snap.data() : null;
}

// ─── Register ──────────────────────────────────────
export async function registerUser(name, email, password) {
  const credential = await createUserWithEmailAndPassword(auth, email, password);
  const user = credential.user;

  // Update display name
  await updateProfile(user, { displayName: name });

  // Save user profile to Firestore
  await setDoc(doc(db, 'users', user.uid), buildUserProfile(name, email));

  return user;
}

// ─── Login ──────────────────────────────────────────
export async function loginUser(email, password) {
  const credential = await signInWithEmailAndPassword(auth, email, password);
  return credential.user;
}

// ─── Google Sign-In ──────────────────────────────────
export async function loginWithGoogle() {
  const result = await signInWithPopup(auth, googleProvider);
  const user = result.user;

  // Create profile doc only on first login
  const userRef = doc(db, 'users', user.uid);
  const snap = await getDoc(userRef);
  if (!snap.exists()) {
    await setDoc(userRef, buildUserProfile(user.displayName || 'Usuário', user.email));
  }

  return user;
}

// ─── Logout ─────────────────────────────────────────
export async function logoutUser() {
  await signOut(auth);
}

// ─── Password Reset ──────────────────────────────────
export async function resetPassword(email) {
  await sendPasswordResetEmail(auth, email);
}

// ─── Auth State Observer ─────────────────────────────
export function observeAuth(callback) {
  return onAuthStateChanged(auth, callback);
}

// ─── Get Current User ────────────────────────────────
export function getCurrentUser() {
  return auth.currentUser;
}
