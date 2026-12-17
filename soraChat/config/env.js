const positiveInt = (value, fallback) => {
  const n = Number.parseInt(value || "", 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

const csv = (value) => (value || "").split(",").map((v) => v.trim()).filter(Boolean);

export const env = Object.freeze({
  nodeEnv: process.env.NODE_ENV || "production",

  // Firebase indépendant de Pal Messenger
  firebaseServiceAccountBase64:
    process.env.SORACHAT_FIREBASE_SERVICE_ACCOUNT_KEY_BASE64 || "",
  firebaseProjectId: process.env.SORACHAT_FIREBASE_PROJECT_ID || "",

  // Passerelle OpenRouter hébergée dans le backend Pal
  palSoraGatewayUrl:
    process.env.PAL_SORACHAT_GATEWAY_URL ||
    "https://pal-backend.vercel.app/api/internal/sora/chat",
  palSoraGatewaySecret:
    process.env.PAL_SORACHAT_GATEWAY_SECRET || "",

  maxOutputTokens: positiveInt(process.env.SORACHAT_MAX_OUTPUT_TOKENS, 1200),
  maxMessageChars: positiveInt(process.env.SORACHAT_MAX_MESSAGE_CHARS, 6000),
  maxHistoryMessages: positiveInt(process.env.SORACHAT_MAX_HISTORY_MESSAGES, 20),
  rateLimitMax: positiveInt(process.env.SORACHAT_RATE_LIMIT_MAX, 20),

  corsOrigins: csv(process.env.SORACHAT_CORS_ORIGINS || "")
});
