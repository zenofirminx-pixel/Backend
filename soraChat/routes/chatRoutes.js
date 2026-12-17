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

const router = Router();

const attachment = z.object({
  name: z.string().trim().min(1).max(180).regex(/^[^\\x00-\\x1f/\\\\]+$/),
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

router.post("/chat", async (req, res, next) => {
  const parsed = body.safeParse(req.body);

  if (!parsed.success) {
    return res.status(400).json({
      error: "Invalid request.",
      details: parsed.error.flatten()
    });
  }

  return chat({ ...req, body: parsed.data }, res, next);
});

router.get("/conversations", conversations);
router.get("/conversations/:conversationId/messages", messages);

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
