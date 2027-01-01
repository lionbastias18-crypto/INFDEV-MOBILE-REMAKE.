import { initializeApp } from "firebase/app";
import {
  Auth,
  getAuth,
  initializeAuth,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  updateProfile,
  indexedDBLocalPersistence,
  browserLocalPersistence,
  inMemoryPersistence,
  browserPopupRedirectResolver,
  GoogleAuthProvider,
  signOut,
  onAuthStateChanged,
  User
} from "firebase/auth";
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  getFirestore,
  doc,
  setDoc,
  getDoc,
  getDocs,
  updateDoc,
  deleteDoc,
  collection,
  query,
  where,
  getDocFromServer,
  setLogLevel
} from "firebase/firestore";
import firebaseConfig from "../firebase-applet-config.json";
import { World } from "./worldPersistence";
import { RealmData } from "../types";
import {
  AuthSessionMetadata,
  buildAuthSessionMetaFromUser,
  clearAuthSessionMeta,
  loadAuthSessionMeta,
  refreshIdTokenSafely,
  SafeTokenRefreshResult,
  saveAuthSessionMeta,
} from "./authSessionPersistence";

export type { AuthSessionMetadata, SafeTokenRefreshResult };
export { loadAuthSessionMeta, saveAuthSessionMeta, clearAuthSessionMeta };

// Initialize Firebase
const app = initializeApp(firebaseConfig);
let authInstance: Auth;
try {
  authInstance = initializeAuth(app, {
    persistence: [
      indexedDBLocalPersistence,
      browserLocalPersistence,
      inMemoryPersistence,
    ],
    popupRedirectResolver: browserPopupRedirectResolver,
  });
} catch {
  authInstance = getAuth(app);
}
export const auth = authInstance;

// Configure resilient Firestore with custom multi-tab local caching
let dbInstance;
try {
  setLogLevel("error");
} catch (e) {
  console.warn("Failed to set Firestore log level", e);
}

try {
  dbInstance = initializeFirestore(app, {
    localCache: persistentLocalCache({
      tabManager: persistentMultipleTabManager()
    }),
    experimentalAutoDetectLongPolling: true
  }, firebaseConfig.firestoreDatabaseId);
} catch (e) {
  console.warn("Failed to initialize Firestore with persistent multi-tab cache, falling back to basic Firestore with auto-detect streaming.", e);
  try {
    dbInstance = initializeFirestore(app, {
      experimentalAutoDetectLongPolling: true
    }, firebaseConfig.firestoreDatabaseId);
  } catch (err) {
    dbInstance = getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
}

export const db = dbInstance;

// Verify connection as specified in the Firebase guidelines
async function testConnection() {
  if (typeof window !== "undefined" && typeof navigator !== "undefined" && !navigator.onLine) {
    console.warn("Firebase client is currently offline according to browser environment.");
    return;
  }
  try {
    await getDocFromServer(doc(db, "test", "connection"));
  } catch (error: any) {
    const errMsg = error instanceof Error ? error.message : String(error);
    const code = error?.code || "";
    if (code === "unavailable" || errMsg.includes("offline") || errMsg.includes("Could not reach")) {
      console.warn("Firebase client or backend is offline. Operating in offline/local fallback mode.", errMsg);
    } else {
      console.warn("Firestore connection check finished:", errMsg);
    }
  }
}
if (typeof window !== "undefined") {
  setTimeout(() => {
    void testConnection();
  }, 1800);
} else {
  void testConnection();
}

export const FIRESTORE_QUOTA_CONSOLE_URL = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/firestore/databases/${firebaseConfig.firestoreDatabaseId}/data?openUpgradeDialog=true`;

// Global quota circuit breaker: pauses background writes cleanly when Firestore hits free daily write limit
const QUOTA_PAUSE_DURATION_MS = 5 * 60 * 1000; // 5 minutes cooldown before allowing retry
let quotaExceededUntil = 0;
let quotaErrorMessage: string | null = null;
const quotaListeners = new Set<(paused: boolean, message: string | null) => void>();

export function isQuotaExceededError(error: unknown): boolean {
  if (!error) return false;
  const anyErr = error as any;
  const code = typeof anyErr?.code === "string" ? anyErr.code.toLowerCase() : "";
  const msg = (error instanceof Error ? error.message : String(error)).toLowerCase();
  return (
    code === "resource-exhausted" ||
    code.endsWith("/resource-exhausted") ||
    msg.includes("resource-exhausted") ||
    msg.includes("quota limit exceeded") ||
    msg.includes("quota exceeded") ||
    msg.includes("free daily write units")
  );
}

export function isFirestoreWritePaused(): boolean {
  return Date.now() < quotaExceededUntil;
}

export function getFirestoreQuotaMessage(): string | null {
  return isFirestoreWritePaused() ? quotaErrorMessage : null;
}

export function onFirestoreQuotaChange(
  listener: (paused: boolean, message: string | null) => void
): () => void {
  quotaListeners.add(listener);
  return () => {
    quotaListeners.delete(listener);
  };
}

let lastQuotaLogTime = 0;
export function markFirestoreQuotaExceeded(error?: unknown): void {
  const alreadyPaused = isFirestoreWritePaused();
  quotaExceededUntil = Date.now() + QUOTA_PAUSE_DURATION_MS;
  const msg =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "Firestore daily free write quota limit exceeded.";
  quotaErrorMessage = msg;

  const now = Date.now();
  if (now - lastQuotaLogTime > 30000) {
    lastQuotaLogTime = now;
    console.warn(
      `[Firestore Quota Guard] Free daily write quota reached. Pausing automatic cloud writes for 5 minutes and saving locally. Upgrade or inspect database: ${FIRESTORE_QUOTA_CONSOLE_URL}`
    );
  }

  if (!alreadyPaused) {
    quotaListeners.forEach((cb) => {
      try {
        cb(true, quotaErrorMessage);
      } catch {}
    });
  }
}

export function clearFirestoreQuotaPause(): void {
  const wasPaused = quotaExceededUntil > 0;
  quotaExceededUntil = 0;
  quotaErrorMessage = null;
  if (wasPaused) {
    quotaListeners.forEach((cb) => {
      try {
        cb(false, null);
      } catch {}
    });
  }
}

// Operations error handling wrapper
export enum OperationType {
  CREATE = "create",
  UPDATE = "update",
  DELETE = "delete",
  LIST = "list",
  GET = "get",
  WRITE = "write",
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
  };
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  if (isQuotaExceededError(error)) {
    markFirestoreQuotaExceeded(error);
    throw new Error("FIRESTORE_QUOTA_EXCEEDED");
  }
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
    },
    operationType,
    path
  };
  console.error("Firestore Error Detailed info: ", JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

let lastAndroidOAuthErrorCode: string | null = null;
if (typeof window !== "undefined") {
  window.addEventListener("android-oauth-error", (ev: Event) => {
    const code = (ev as CustomEvent<{ code?: string }>)?.detail?.code;
    if (code) {
      lastAndroidOAuthErrorCode = code;
    }
  });
}

export function isNativeCapacitorAndroid(): boolean {
  if (typeof window === "undefined") return false;
  const cap = (window as any).Capacitor;
  if (cap?.isNativePlatform?.() || cap?.getPlatform?.() === "android") return true;
  return (
    typeof navigator !== "undefined" &&
    /Android/i.test(navigator.userAgent || "") &&
    (window.location.origin === "https://localhost" || Boolean(cap))
  );
}

export function formatAuthError(error: unknown, lang: string = "es"): string {
  if (!error) return "";
  const err = error as any;
  const code = String(err?.code || "").toLowerCase();
  const message = String(err?.message || "").toLowerCase();
  const host = typeof window !== "undefined" ? window.location.hostname : "localhost";

  // Domain & WebView specific errors
  if (code === "auth/unauthorized-domain") {
    return lang === "es"
      ? `Dominio "${host}" no autorizado en Firebase Console -> Authentication -> Configuración -> Dominios autorizados.`
      : `Domain "${host}" is not authorized in Firebase Console -> Authentication -> Settings -> Authorized domains.`;
  }
  if (code === "auth/disallowed-useragent" || message.includes("disallowed_useragent")) {
    return lang === "es"
      ? "Google bloqueó el acceso dentro del WebView integrado (403 disallowed_useragent). Usa inicio de sesión por correo o juega como Invitado en el APK."
      : "Google blocked sign-in inside the embedded WebView (403 disallowed_useragent). Use email sign-in or Guest mode in the APK.";
  }

  // Email / Password specific errors
  if (code === "auth/invalid-email") {
    return lang === "es"
      ? "El formato del correo electrónico no es válido. Ejemplo: jugador@gmail.com"
      : "The email address format is not valid. Example: player@gmail.com";
  }
  if (code === "auth/user-not-found") {
    return lang === "es"
      ? "No existe ninguna cuenta registrada con este correo. Puedes crear una en la pestaña 'Registrarse'."
      : "No account found with this email. You can create one in the 'Register' tab.";
  }
  if (code === "auth/wrong-password") {
    return lang === "es"
      ? "Contraseña incorrecta. Verifica mayúsculas o utiliza 'Recuperar contraseña'."
      : "Incorrect password. Check case sensitivity or use 'Reset Password'.";
  }
  if (code === "auth/invalid-credential" || code === "auth/invalid-login-credentials") {
    return lang === "es"
      ? "Credenciales incorrectas. Comprueba tu correo y contraseña o regístrate si no tienes cuenta."
      : "Invalid login credentials. Please check your email and password or register.";
  }
  if (code === "auth/email-already-in-use") {
    return lang === "es"
      ? "Ya existe una cuenta con este correo. Inicia sesión o recupera tu contraseña."
      : "An account already exists with this email. Please sign in or reset password.";
  }
  if (code === "auth/weak-password") {
    return lang === "es"
      ? "La contraseña es muy corta o débil. Debe tener al menos 6 caracteres."
      : "The password is too weak. It must be at least 6 characters.";
  }
  if (code === "auth/user-disabled") {
    return lang === "es"
      ? "Esta cuenta de usuario ha sido inhabilitada."
      : "This user account has been disabled.";
  }
  if (
    code === "auth/user-token-expired" ||
    code === "auth/invalid-user-token" ||
    code === "auth/token-expired"
  ) {
    return lang === "es"
      ? "Tu sesión expiró por seguridad. Inicia sesión nuevamente; tus mundos y datos locales permanecen intactos."
      : "Your session expired for security. Please sign in again; your worlds and local data remain intact.";
  }
  if (code === "auth/too-many-requests") {
    return lang === "es"
      ? "Demasiados intentos fallidos. Por seguridad, espera 2 minutos o restablece tu contraseña."
      : "Too many unsuccessful login attempts. For security, wait 2 minutes or reset password.";
  }

  // Popup & Redirect errors
  if (code === "auth/missing-initial-state" || code === "auth/no-auth-event") {
    return lang === "es"
      ? "El navegador bloqueó el almacenamiento de sesión durante la redirección. Permite cookies o abre en Chrome/Safari."
      : "Browser storage was blocked during redirect. Enable cookies or open in Chrome/Safari.";
  }
  if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") {
    return lang === "es"
      ? "Inicio de sesión con Google cancelado por el usuario."
      : "Google Sign-In was cancelled by user.";
  }
  if (code === "auth/popup-blocked") {
    return lang === "es"
      ? "El navegador bloqueó la ventana emergente. Permite las ventanas emergentes para este sitio e inténtalo de nuevo."
      : "The browser blocked the popup. Allow popups for this site and try again.";
  }
  if (code === "auth/operation-not-supported-in-this-environment") {
    return lang === "es"
      ? "Este entorno bloquea ventanas emergentes. Utiliza inicio de sesión con correo y contraseña o juega como invitado."
      : "This environment blocks popups. Use email/password sign-in or play as guest.";
  }
  if (code === "auth/timeout") {
    return lang === "es"
      ? "El servidor de autenticación tardó demasiado en responder. Revisa tu conexión a internet e inténtalo de nuevo."
      : "Authentication timed out. Check your internet connection and try again.";
  }
  if (code === "auth/network-request-failed") {
    return lang === "es"
      ? "Sin conexión a internet o fallo de red al conectar con Firebase. Revisa tu red."
      : "Network error while connecting to Firebase. Check your internet connection.";
  }
  if (code === "auth/operation-not-allowed") {
    return lang === "es"
      ? "Este método de inicio de sesión no está habilitado en Firebase Authentication."
      : "This sign-in method is not enabled in Firebase Authentication.";
  }
  if (code === "auth/account-exists-with-different-credential") {
    return lang === "es"
      ? "Ya existe una cuenta con ese correo usando otro método de inicio."
      : "An account already exists with this email using a different sign-in method.";
  }

  const detail = err?.code || (err?.message ? String(err.message).slice(0, 90) : "");
  return lang === "es"
    ? `Error de autenticación${detail ? ` (${detail})` : ""}`
    : `Authentication error${detail ? ` (${detail})` : ""}`;
}

export const formatGoogleAuthError = formatAuthError;

// Safe promise timeout watchdog so login/register never hangs indefinitely
export function withAuthTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number = 22000,
  timeoutCode: string = "auth/timeout"
): Promise<T> {
  let timer: any = null;
  const timeoutPromise = new Promise<T>((_, reject) => {
    timer = setTimeout(() => {
      const err = new Error(timeoutCode);
      (err as any).code = timeoutCode;
      reject(err);
    }, timeoutMs);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

export function getCurrentFirebaseUser(): User | null {
  return auth.currentUser;
}

/**
 * Waits for Firebase Auth to finish hydrating persisted credentials from IndexedDB / localStorage
 * before deciding whether the user is signed out. Prevents flashing the login screen on cold boot
 * or right after an in-place APK update.
 */
export async function waitForAuthReady(timeoutMs: number = 6000): Promise<User | null> {
  try {
    if (typeof (auth as any).authStateReady === "function") {
      await withAuthTimeout((auth as any).authStateReady(), timeoutMs, "auth/ready-timeout");
      return auth.currentUser;
    }
    return await new Promise<User | null>((resolve) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        resolve(auth.currentUser);
      }, timeoutMs);
      const unsub = onAuthStateChanged(auth, (u) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        unsub();
        resolve(u);
      });
    });
  } catch {
    return auth.currentUser;
  }
}

export async function ensureFreshFirebaseIdToken(options?: {
  forceRefresh?: boolean;
}): Promise<SafeTokenRefreshResult> {
  const isOnline =
    typeof navigator === "undefined" || typeof navigator.onLine !== "boolean"
      ? true
      : navigator.onLine;
  return refreshIdTokenSafely({
    user: auth.currentUser,
    isOnline,
    forceRefresh: Boolean(options?.forceRefresh),
  });
}

export function persistAuthSessionSnapshot(user: User, appVersionCode?: number): void {
  saveAuthSessionMeta(buildAuthSessionMetaFromUser(user, { appVersionCode }));
}

export async function checkGoogleRedirectResult(): Promise<User | null> {
  try {
    const result = await withAuthTimeout(getRedirectResult(auth), 12000);
    if (result?.user) {
      persistAuthSessionSnapshot(result.user);
    }
    return result?.user ?? null;
  } catch (error: any) {
    console.error("Google redirect result error:", error);
    throw error;
  }
}

// Public API Auth: Google Sign-In
export async function loginWithGoogle(options?: {
  forceAccountSelect?: boolean;
}): Promise<User | null> {
  lastAndroidOAuthErrorCode = null;
  const nativeAndroid = isNativeCapacitorAndroid();
  const provider = new GoogleAuthProvider();
  if (options?.forceAccountSelect) {
    provider.setCustomParameters({ prompt: "select_account" });
  }

  try {
    const result = await withAuthTimeout(signInWithPopup(auth, provider), 25000);
    if (result.user) {
      persistAuthSessionSnapshot(result.user);
    }
    return result.user;
  } catch (error: any) {
    if (lastAndroidOAuthErrorCode) {
      const code = lastAndroidOAuthErrorCode;
      lastAndroidOAuthErrorCode = null;
      throw Object.assign(new Error(code), { code });
    }
    const code = String(error?.code || "");
    if (
      nativeAndroid &&
      (code === "auth/popup-blocked" ||
        code === "auth/operation-not-supported-in-this-environment")
    ) {
      await signInWithRedirect(auth, provider);
      return null;
    }
    console.error("Authentication error using Google:", error);
    throw error;
  }
}

// Public API Auth: Email + Password Sign-In
export async function loginWithEmail(email: string, password: string): Promise<User> {
  const cleanEmail = email.trim();
  if (!cleanEmail) {
    const err = new Error("auth/invalid-email");
    (err as any).code = "auth/invalid-email";
    throw err;
  }
  if (!password) {
    const err = new Error("auth/wrong-password");
    (err as any).code = "auth/wrong-password";
    throw err;
  }
  const cred = await withAuthTimeout(
    signInWithEmailAndPassword(auth, cleanEmail, password),
    22000
  );
  return cred.user;
}

// Public API Auth: Email + Password Registration
export async function registerWithEmail(
  email: string,
  password: string,
  displayName?: string
): Promise<User> {
  const cleanEmail = email.trim();
  if (!cleanEmail) {
    const err = new Error("auth/invalid-email");
    (err as any).code = "auth/invalid-email";
    throw err;
  }
  if (!password || password.length < 6) {
    const err = new Error("auth/weak-password");
    (err as any).code = "auth/weak-password";
    throw err;
  }
  const cleanDisplay = (displayName || "").trim();
  const cred = await withAuthTimeout(
    createUserWithEmailAndPassword(auth, cleanEmail, password),
    25000
  );
  const user = cred.user;
  if (cleanDisplay) {
    try {
      await updateProfile(user, { displayName: cleanDisplay });
    } catch (e) {
      console.warn("Could not set displayName on registered user:", e);
    }
  }
  return user;
}

// Public API Auth: Password Recovery Email
export async function sendPasswordReset(email: string): Promise<void> {
  const cleanEmail = email.trim();
  if (!cleanEmail) {
    const err = new Error("auth/invalid-email");
    (err as any).code = "auth/invalid-email";
    throw err;
  }
  await withAuthTimeout(
    sendPasswordResetEmail(auth, cleanEmail),
    20000
  );
}

// Public API Auth: Sign Out (explicit user action only; never wipes local worlds or settings)
export async function logoutFirebase(): Promise<void> {
  try {
    await signOut(auth);
  } catch (error: any) {
    console.error("Sign out error:", error);
    throw error;
  } finally {
    clearAuthSessionMeta();
  }
}

export const logoutGoogle = logoutFirebase;

// Firestore Worlds API
export async function saveWorldToFirestore(world: World): Promise<void> {
  if (isFirestoreWritePaused()) {
    throw new Error("FIRESTORE_QUOTA_EXCEEDED");
  }
  if (world.worldType === "debug") return;
  const docPath = `worlds/${world.id}`;
  try {
    const docRef = doc(db, "worlds", world.id);
    const now = Date.now();
    await setDoc(docRef, {
      id: world.id,
      name: world.name,
      creator: world.creator,
      creatorName: world.creatorName || world.creator,
      createdAt: world.createdAt,
      updatedAt: world.updatedAt || now,
      revision: (world.revision || 0) + 1,
      playerPos: world.playerPos,
      gameMode: world.gameMode || "survival",
      worldType: world.worldType || "normal",
      ...(typeof world.seed === "number" ? { seed: world.seed } : {}),
      edits: world.edits || {},
      blockColors: world.blockColors || {},
      survivalInventory: world.survivalInventory || {},
      chestInventories: world.chestInventories || {},
      furnaceStates: world.furnaceStates || {},
      villagerStates: world.villagerStates || {},
      worldDrops: Array.isArray(world.worldDrops) ? world.worldDrops.slice(0, 64) : [],
      toolEnchantments: world.toolEnchantments || {},
      equippedArmor: world.equippedArmor || { helmet: null, chestplate: null, leggings: null, boots: null },
      waypoints: Array.isArray(world.waypoints) ? world.waypoints.slice(0, 100) : [],
      difficulty: world.difficulty || "normal",
      dayNightCycle: typeof world.dayNightCycle === "boolean" ? world.dayNightCycle : true,
      weatherMode: world.weatherMode || "dynamic",
      chunkPreset: world.chunkPreset || "balanced",
      activeAddons: Array.isArray(world.activeAddons) ? world.activeAddons : [],
      templateId: world.templateId || "classic_wild",
      biomeProfile: world.biomeProfile || "default",
      boundaryRadius: typeof world.boundaryRadius === "number" ? world.boundaryRadius : 1200,
      ...(world.customModeRules ? { customModeRules: world.customModeRules } : {}),
      ...(world.minigameConfig ? { minigameConfig: world.minigameConfig } : {}),
      hardcoreDead: Boolean(world.hardcoreDead),
    }, { merge: true });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}

export async function loadWorldsFromFirestore(userId: string): Promise<World[]> {
  const colPath = "worlds";
  try {
    const q = query(collection(db, "worlds"), where("creator", "==", userId));
    const snapshot = await getDocs(q);
    const resultWorlds: World[] = [];
    snapshot.forEach((docSnap) => {
      const d = docSnap.data();
      resultWorlds.push({
        id: d.id,
        name: d.name,
        creator: d.creator,
        creatorName: d.creatorName,
        createdAt: d.createdAt,
        updatedAt: typeof d.updatedAt === "number" ? d.updatedAt : d.createdAt,
        revision: typeof d.revision === "number" ? d.revision : 1,
        playerPos: d.playerPos || { x: 0, y: 80, z: 0 },
        gameMode: d.gameMode || "survival",
        worldType: d.worldType || "normal",
        ...(typeof d.seed === "number" ? { seed: d.seed } : {}),
        edits: d.edits || {},
        blockColors: d.blockColors || {},
        survivalInventory: d.survivalInventory || {},
        chestInventories: d.chestInventories || {},
        furnaceStates: d.furnaceStates || {},
        villagerStates: d.villagerStates || {},
        worldDrops: Array.isArray(d.worldDrops) ? d.worldDrops : [],
        toolEnchantments: d.toolEnchantments || {},
        equippedArmor: d.equippedArmor || { helmet: null, chestplate: null, leggings: null, boots: null },
        waypoints: Array.isArray(d.waypoints) ? d.waypoints : [],
        difficulty: d.difficulty || "normal",
        dayNightCycle: typeof d.dayNightCycle === "boolean" ? d.dayNightCycle : true,
        weatherMode: d.weatherMode || "dynamic",
        chunkPreset: d.chunkPreset || "balanced",
        activeAddons: Array.isArray(d.activeAddons) ? d.activeAddons : [],
        templateId: d.templateId || "classic_wild",
        biomeProfile: d.biomeProfile || "default",
        boundaryRadius: typeof d.boundaryRadius === "number" ? d.boundaryRadius : 1200,
        customModeRules: d.customModeRules,
        minigameConfig: d.minigameConfig,
        hardcoreDead: Boolean(d.hardcoreDead),
      });
    });
    return resultWorlds;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, colPath);
    return [];
  }
}

export async function deleteWorldFromFirestore(worldId: string): Promise<void> {
  if (isFirestoreWritePaused()) {
    throw new Error("FIRESTORE_QUOTA_EXCEEDED");
  }
  const docPath = `worlds/${worldId}`;
  try {
    const docRef = doc(db, "worlds", worldId);
    await deleteDoc(docRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}

export async function batchUpdateWorldInFirestore(
  worldId: string,
  patchFields: Record<string, any>
): Promise<void> {
  const keys = Object.keys(patchFields);
  if (keys.length === 0) return;
  if (isFirestoreWritePaused()) {
    throw new Error("FIRESTORE_QUOTA_EXCEEDED");
  }
  const docPath = `worlds/${worldId}`;
  try {
    const docRef = doc(db, "worlds", worldId);
    // Split huge batch updates into safe chunks (<= 1500 field patches per write)
    const CHUNK_LIMIT = 1500;
    for (let i = 0; i < keys.length; i += CHUNK_LIMIT) {
      if (isFirestoreWritePaused()) break;
      const slice: Record<string, any> = {};
      const end = Math.min(keys.length, i + CHUNK_LIMIT);
      for (let j = i; j < end; j++) {
        const k = keys[j];
        slice[k] = patchFields[k];
      }
      await updateDoc(docRef, slice);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, docPath);
  }
}

// Firestore Realms API
export async function createRealmInFirestore(realm: RealmData): Promise<void> {
  if (isFirestoreWritePaused()) {
    throw new Error("FIRESTORE_QUOTA_EXCEEDED");
  }
  const docPath = `realms/${realm.id}`;
  try {
    await setDoc(doc(db, "realms", realm.id), {
      id: realm.id,
      joinCode: realm.joinCode,
      name: realm.name,
      tier: realm.tier,
      maxFriends: realm.maxFriends,
      maxWorlds: realm.maxWorlds,
      ownerUid: realm.ownerUid,
      ownerEmail: realm.ownerEmail.toLowerCase(),
      ownerName: realm.ownerName || realm.ownerEmail,
      invitedEmails: realm.invitedEmails || [],
      memberEmails: realm.memberEmails || [],
      worldIds: realm.worldIds || [],
      worldsMeta: realm.worldsMeta || [],
      activeWorldId: realm.activeWorldId || "",
      createdAt: realm.createdAt,
      updatedAt: realm.updatedAt,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, docPath);
  }
}

export async function updateRealmInFirestore(
  realmId: string,
  updates: Partial<RealmData>
): Promise<void> {
  if (isFirestoreWritePaused()) {
    throw new Error("FIRESTORE_QUOTA_EXCEEDED");
  }
  const docPath = `realms/${realmId}`;
  try {
    const cleanUpdates: Record<string, any> = { ...updates, updatedAt: updates.updatedAt || Date.now() };
    Object.keys(cleanUpdates).forEach((k) => {
      if (cleanUpdates[k] === undefined) delete cleanUpdates[k];
    });
    await updateDoc(doc(db, "realms", realmId), cleanUpdates);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, docPath);
  }
}

export async function deleteRealmFromFirestore(realmId: string): Promise<void> {
  const docPath = `realms/${realmId}`;
  try {
    await deleteDoc(doc(db, "realms", realmId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}

export async function getRealmByCodeFromFirestore(code: string): Promise<RealmData | null> {
  const cleanCode = code.trim().toUpperCase();
  const docPath = `realms/${cleanCode}`;
  try {
    const snap = await getDoc(doc(db, "realms", cleanCode));
    if (!snap.exists()) return null;
    return snap.data() as RealmData;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, docPath);
    return null;
  }
}

