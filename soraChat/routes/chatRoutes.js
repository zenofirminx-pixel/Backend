import { Router } from "express";
import { z } from "zod";
import {
  chat,
  conversations,
  messages,
  branch,
  share,
  ephemeral,
  search,
  removeConversation,
  sharedConversation
} from "../controllers/chatController.js";
import { requireUser } from "../middleware/auth.js";
import { env } from "../config/env.js";
import { sendMessage, getImage } from "../services/chatService.js";

const router = Router();

const attachment = z.object({
  name: z.string().trim().min(1).max(180).regex(/^[^\x00-\x1F\/\\]+$/),
  mimeType: z.enum([
    "image/jpeg",
    "application/pdf",
    "text/plain",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  ]),
  type: z.enum(["image", "document"]),
  data: z.string().min(4).max(4_194_304)
}).strict();

const body = z.object({
  conversationId: z.string().min(1).max(120).optional(),
  message: z.string().trim().min(1).max(env.maxMessageChars),
  history: z.array(z.object({
    role: z.enum(["user", "assistant"]),
    content: z.string().min(1).max(env.maxMessageChars)
  }).strict()).max(env.maxHistoryMessages).optional(),
  language: z.string().trim().max(30).optional(),
  attachment: attachment.optional()
}).strict();

router.get("/shared/:token", sharedConversation);

router.use(requireUser);

async function streamChat(uid, data, res, next, withSteps) {
  const send = (event) => {
    if (res.destroyed) return;
    if (!res.headersSent) {
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        "X-Accel-Buffering": "no"
      });
    }
    res.write(`data: ${JSON.stringify(event)}\n\n`);
  };

  try {
    const result = await sendMessage({ uid, ...data }, {
      onDelta: (delta) => send({ delta }),
      // Les étapes ne sont envoyées qu'aux applications qui les demandent.
      onStep: withSteps ? (status) => send({ status }) : undefined
    });
    send({ done: true, conversationId: result.conversationId, reply: result.reply });
    res.end();
  } catch (error) {
    // Rien n'a encore été envoyé : réponse d'erreur habituelle.
    if (!res.headersSent) return next(error);
    console.error("[SoraChat stream]", error.message);
    // Les erreurs de saisie (pièce jointe...) gardent leur message.
    send({ error: error.status === 400 ? error.message : "The answer was interrupted." });
    res.end();
  }
}

router.post("/chat", async (req, res, next) => {
  const parsed = body.safeParse(req.body);

  if (!parsed.success) {
    return res.status(400).json({
      error: "Invalid request.",
      details: parsed.error.flatten()
    });
  }

  // L'application demande le streaming avec cet en-tête.
  if (req.headers.accept?.includes("text/event-stream")) {
    return streamChat(req.user.uid, parsed.data, res, next, req.headers["x-sora-steps"] === "1");
  }

  return chat({ ...req, body: parsed.data }, res, next);
});

router.get("/conversations", conversations);
router.get("/conversations/:conversationId/messages", messages);

router.get("/conversations/:conversationId/images/:imageId", async (req, res, next) => {
  try {
    const image = await getImage(req.user.uid, req.params.conversationId, req.params.imageId);
    if (!image) return res.status(404).json({ error: "Image not found." });
    return res.json(image);
  } catch (error) {
    return next(error);
  }
});

router.post("/conversations/:conversationId/branches", branch);
router.post("/conversations/:conversationId/share", share);

router.post("/conversations/:conversationId/ephemeral", (req, res, next) => {
  const parsed = z.object({ enabled: z.boolean() }).strict().safeParse(req.body);

  if (!parsed.success) {
    return res.status(400).json({ error: "Invalid ephemeral settings." });
  }

  return ephemeral({ ...req, body: parsed.data }, res, next);
});

router.get("/conversations/:conversationId/search", search);
router.delete("/conversations/:conversationId", removeConversation);

export default router;
