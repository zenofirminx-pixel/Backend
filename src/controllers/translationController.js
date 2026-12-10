import * as translation from '../services/translationService.js';
import { success, asyncHandler } from '../utils/http.js';

export const translate = asyncHandler(async (req, res) => {
  const result = await translation.translateText({
    text: req.body.text,
    targetLanguage: req.body.targetLanguage
  });

  return success(res, result);
});
