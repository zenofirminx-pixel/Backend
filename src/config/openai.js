import OpenAI from 'openai';
import { env } from './env.js';

const clients = new Map();

function getClient(apiKey) {
  if (!clients.has(apiKey)) {
    clients.set(apiKey, new OpenAI({
      apiKey,
      baseURL: 'https://openrouter.ai/api/v1',
      timeout: 45000,
      maxRetries: 0
    }));
  }

  return clients.get(apiKey);
}

function createConfigError() {
  const error = new Error('Le service IA Sora n’est pas encore configuré.');
  error.status = 503;
  error.code = 'OPENAI_NOT_CONFIGURED';
  return error;
}

function shouldTryNextKey(error) {
  const status = Number(error?.status || error?.statusCode);

  if ([401, 402, 403, 408, 429].includes(status)) {
    return true;
  }

  if (status >= 500 && status <= 599) {
    return true;
  }

  const code = String(error?.code || '').toUpperCase();

  return [
    'ECONNRESET',
    'ECONNREFUSED',
    'ETIMEDOUT',
    'ECONNABORTED',
    'EAI_AGAIN',
    'UND_ERR_CONNECT_TIMEOUT',
    'UND_ERR_HEADERS_TIMEOUT',
    'API_CONNECTION_ERROR',
    'API_TIMEOUT'
  ].includes(code);
}

export function getOpenAI() {
  const apiKey = env.openrouterApiKeys[0];

  if (!apiKey) {
    throw createConfigError();
  }

  return getClient(apiKey);
}

export async function createChatCompletionWithFallback(params, options) {
  const keys = env.openrouterApiKeys;

  if (!keys.length) {
    throw createConfigError();
  }

  let lastError;

  for (let index = 0; index < keys.length; index += 1) {
    try {
      return await getClient(keys[index])
        .chat.completions.create(params, options);
    } catch (error) {
      lastError = error;

      const hasNextKey = index < keys.length - 1;

      if (!hasNextKey || !shouldTryNextKey(error)) {
        throw error;
      }
    }
  }

  throw lastError || createConfigError();
}
