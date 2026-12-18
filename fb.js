// Central Firebase bootstrap (modular SDK v13.5.1 via ES-module CDN). NO Storage SDK is imported on purpose.
import { initializeApp } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js";
import {
  initializeAuth, getAuth, indexedDBLocalPersistence, browserLocalPersistence,
  browserSessionPersistence, browserPopupRedirectResolver
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";
import {
  initializeFirestore, getFirestore, persistentLocalCache,
  persistentMultipleTabManager, persistentSingleTabManager
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";

export const app = initializeApp(firebaseConfig);

// ---- Auth: IndexedDB -> localStorage -> session fallback (keeps Capacitor WebViews signed in) ----
let _auth;
try {
  _auth = initializeAuth(app, {
    persistence: [indexedDBLocalPersistence, browserLocalPersistence, browserSessionPersistence],
    popupRedirectResolver: browserPopupRedirectResolver
  });
} catch (e) {
  _auth = getAuth(app);
}
export const auth = _auth;

// ---- Firestore: multi-tab persistent cache with safe fallbacks ----
let _db;
try {
  _db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
} catch (e1) {
  try {
    _db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentSingleTabManager({}) }) });
  } catch (e2) {
    _db = getFirestore(app);
  }
}
export const db = _db;

export * from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";
export * from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";
