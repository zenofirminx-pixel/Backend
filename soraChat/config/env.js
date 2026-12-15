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

  // Même pool de clés OpenRouter que Pal Messenger
  openrouterApiKeys: [...new Set([
    ...Array.from({ length: 10 }, (_, i) =>
      process.env[`OPENROUTER_API_KEY_${i + 1}`] || ""
    ),
    process.env.OPENROUTER_API_KEY || "",
    process.env.OPENAI_API_KEY || ""
  ].map((v) => v.trim()).filter(Boolean))],

  model: process.env.OPENAI_MODEL || "gpt-4o-mini",

  maxOutputTokens: positiveInt(process.env.SORACHAT_MAX_OUTPUT_TOKENS, 1200),
  maxMessageChars: positiveInt(process.env.SORACHAT_MAX_MESSAGE_CHARS, 6000),
  maxHistoryMessages: positiveInt(process.env.SORACHAT_MAX_HISTORY_MESSAGES, 20),
  rateLimitMax: positiveInt(process.env.SORACHAT_RATE_LIMIT_MAX, 20),

  corsOrigins: csv(process.env.SORACHAT_CORS_ORIGINS || "")
});
