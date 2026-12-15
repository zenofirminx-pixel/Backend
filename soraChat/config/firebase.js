import { getApps, initializeApp, cert } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { env } from "./env.js";

function loadAccount() {
  if (!env.firebaseServiceAccountBase64) return null;
  try {
    return JSON.parse(Buffer.from(env.firebaseServiceAccountBase64, "base64").toString("utf8"));
  } catch {
    throw new Error("SORACHAT_FIREBASE_SERVICE_ACCOUNT_BASE64 must contain base64-encoded service-account JSON.");
  }
}

const appName = "sorachat-server";
let app = getApps().find((item) => item.name === appName);
if (!app) {
  const account = loadAccount();
  if (account) {
    app = initializeApp({
      credential: cert({
        ...account,
        ...(env.firebaseProjectId ? { projectId: env.firebaseProjectId } : {})
      })
    }, appName);
  }
}

export const firebaseConfigured = Boolean(app);
export const db = app ? getFirestore(app) : null;
export const auth = app ? getAuth(app) : null;
export { FieldValue };

export function requireFirebase() {
  if (!firebaseConfigured) {
    const error = new Error("SoraChat Firebase is not configured.");
    error.status = 503;
    error.code = "SORACHAT_FIREBASE_NOT_CONFIGURED";
    throw error;
  }
}
