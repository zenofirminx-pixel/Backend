import OpenAI from 'openai';
import { env } from './env.js';

const clients = new Map();

function getClient(apiKey) {
  if (!clients.has(apiKey)) {
    clients.set(apiKey, new OpenAI({
      apiKey,
      baseURL: 'https://openrouter.ai/api/v1',
      timeout: 45000,
      maxRetries: 1
    }));
  }

  return clients.get(apiKey);
}

export function getOpenAI() {
  const apiKey = env.openrouterApiKeys[0];

  if (!apiKey) {
    const error = new Error('Le service IA Pal n’est pas encore configuré.');
    error.status = 503;
    error.code = 'OPENAI_NOT_CONFIGURED';
    throw error;
  }

  return getClient(apiKey);
}

export async function createChatCompletionWithFallback(params) {
  const keys = env.openrouterApiKeys;

  if (!keys.length) {
    const error = new Error('Le service IA Pal n’est pas encore configuré.');
    error.status = 503;
    error.code = 'OPENAI_NOT_CONFIGURED';
    throw error;
  }

  for (let index = 0; index < keys.length; index += 1) {
    try {
      return await getClient(keys[index]).chat.completions.create(params);
    } catch (error) {
      if (error?.status !== 401 || index === keys.length - 1) {
        throw error;
      }
    }
  }
}
