import OpenAI from 'openai';
import { env } from './env.js';

let client;

export function getTranslationAI() {
  if (!env.translationApiKey) {
    const error = new Error('Le service de traduction n’est pas configuré.');
    error.status = 503;
    error.code = 'TRANSLATION_NOT_CONFIGURED';
    throw error;
  }

  client ||= new OpenAI({
    apiKey: env.translationApiKey,
    baseURL: 'https://openrouter.ai/api/v1',
    timeout: 45000,
    maxRetries: 1
  });

  return client;
}

export function getTranslationModel() {
  return env.translationModel;
}
