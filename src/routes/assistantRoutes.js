import { Router } from 'express';
import { z } from 'zod';
import { chat, history } from '../controllers/assistantController.js';
import { validateBody } from '../middleware/validate.js';
import { requireCsrf } from '../middleware/csrf.js';
import { env } from '../config/env.js';

const router = Router();

const attachmentSchema = z.object({
  name: z.string()
    .trim()
    .min(1)
    .max(180)
    .regex(/^[^\x00-\x1F/\\]+$/),
  mimeType: z.enum([
    'image/jpeg',
    'application/pdf',
    'text/plain',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ]),
  type: z.enum(['image', 'document']),
  data: z.string()
    .min(4)
    .max(4_194_304)
    .regex(/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/)
}).strict().superRefine((file, ctx) => {
  if (file.type === 'image' && file.mimeType !== 'image/jpeg') {
    ctx.addIssue({
      code: 'custom',
      message: 'Format image invalide.',
      path: ['mimeType']
    });
  }

  if (file.type === 'document' && file.mimeType === 'image/jpeg') {
    ctx.addIssue({
      code: 'custom',
      message: 'Type de document invalide.',
      path: ['type']
    });
  }
});

const schema = z.object({
  message: z.string().trim().min(1).max(env.assistantMaxMessageChars),
  history: z.array(
    z.object({
      role: z.enum(['user', 'assistant']),
      content: z.string().min(1).max(env.assistantMaxMessageChars)
    }).strict()
  ).max(env.assistantMaxHistoryMessages).optional().default([]),
  language: z.string().trim().max(20).optional(),
  attachment: attachmentSchema.optional()
}).strict();

router.post('/chat', requireCsrf, validateBody(schema), chat);
router.get('/history', history);

export default router;
