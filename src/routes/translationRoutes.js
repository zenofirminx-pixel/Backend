import { Router } from 'express';
import { z } from 'zod';
import { validateBody } from '../middleware/validate.js';
import { requireCsrf } from '../middleware/csrf.js';
import * as controller from '../controllers/translationController.js';

const router = Router();

const translateSchema = z.object({
  text: z.string().trim().min(1).max(5000),
  targetLanguage: z.enum(['en', 'fr', 'es', 'pt', 'ar', 'zh', 'de', 'sw', 'ja', 'ru'])
}).strict();

router.post('/translate', requireCsrf, validateBody(translateSchema), controller.translate);

export default router;
