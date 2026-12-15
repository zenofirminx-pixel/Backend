# SoraChat — standalone AI chat backend

This is an independent Express application intended to live inside the existing
`~/Backend/soraChat` directory. It is **not** Pal AI and contains no Pal social
features, Pal founder/company identity, feed, posts, comments, or social APIs.

## Features
- Standalone Express app and Vercel entry point.
- Firebase Admin initialized from SoraChat-specific credentials.
- Firebase ID-token authentication.
- OpenRouter chat completion with sequential fallback across up to 10 keys.
- Separate Firestore namespace: `soraChatUsers/{uid}/conversations/{conversationId}/messages`.
- Conversation listing, message history, and new chat conversations.
- JPEG image, PDF, TXT, and DOCX attachments.
- Basic request validation and rate limiting.

## Environment variables

Set these on the SoraChat deployment (do not put secrets in source control):

- `SORACHAT_FIREBASE_SERVICE_ACCOUNT_BASE64` — base64-encoded Firebase service-account JSON.
- `SORACHAT_FIREBASE_PROJECT_ID` — optional project ID override.
- `SORACHAT_OPENROUTER_API_KEY_1` ... `SORACHAT_OPENROUTER_API_KEY_10` — SoraChat keys.
- `SORACHAT_OPENROUTER_API_KEY` — optional single-key fallback.
- `OPENROUTER_API_KEY_1` ... `OPENROUTER_API_KEY_10` — optional shared fallback if you intentionally want to reuse the existing backend's key pool.
- `SORACHAT_OPENROUTER_MODEL` — defaults to `openai/gpt-4o-mini`.
- `SORACHAT_MAX_OUTPUT_TOKENS` — defaults to `1200`.
- `SORACHAT_MAX_MESSAGE_CHARS` — defaults to `6000`.
- `SORACHAT_MAX_HISTORY_MESSAGES` — defaults to `20`.
- `SORACHAT_CORS_ORIGINS` — comma-separated allowed origins.
- `SORACHAT_RATE_LIMIT_MAX` — defaults to `20` requests per minute.

SoraChat-specific keys are preferred. Shared OpenRouter keys are only fallback
configuration; Firebase credentials and Firestore data remain separate.

## Mounting and deployment

Copy this folder to `~/Backend/soraChat`. The module exports its own app from
`api/index.js`; it does not import `src/app.js`.

For a separate Vercel project rooted at the repository, configure the project
to use a dedicated entrypoint/build configuration for `soraChat/api/index.js`.
Do not overwrite the root `vercel.json`, because that belongs to Pal Messenger.
A separate deployment configuration can be added once the Vercel project layout
is chosen.

## API

All endpoints are under `/api/sora`:

- `GET /health` — health check.
- `POST /chat` — `{ conversationId?, message, history?, language?, attachment? }`
- `GET /conversations` — list the authenticated user's conversations.
- `GET /conversations/:conversationId/messages` — retrieve messages.

Send `Authorization: Bearer <Firebase ID token>` on protected routes.
Attachment shape: `{ name, mimeType, type, data }`, where `data` is base64.
Supported MIME types: `image/jpeg`, `application/pdf`, `text/plain`, and
`application/vnd.openxmlformats-officedocument.wordprocessingml.document`.

The server validates attachment size and basic file signatures. This is not
malware scanning; clients should only upload files they are authorized to share.
