import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { env } from '../config/env.js';
import { createChatCompletionWithFallback } from '../config/openai.js';

const contentBlockSchema = z.object({
  type: z.string().min(1).max(40)
}).passthrough();

const messageSchema = z.object({
  role: z.enum(['system', 'user', 'assistant']),
  content: z.union([
    z.string().max(200000),
    z.array(contentBlockSchema).min(1).max(8)
  ])
}).strict();

const gatewaySchema = z.object({
  messages: z.array(messageSchema).min(1).max(24),
  max_tokens: z.number().int().min(1).max(4000),
  temperature: z.number().min(0).max(1.5)
}).strict();

function unauthorized() {
  return Object.assign(new Error('Unauthorized gateway request.'), {
    status: 401,
    code: 'GATEWAY_UNAUTHORIZED'
  });
}

function verifyGatewaySecret(value) {
  const expected = env.soraGatewaySecret;

  if (!expected || typeof value !== 'string') return false;

  const receivedBuffer = Buffer.from(value);
  const expectedBuffer = Buffer.from(expected);

  return receivedBuffer.length === expectedBuffer.length &&
    timingSafeEqual(receivedBuffer, expectedBuffer);
}

export async function handleSoraGateway(req, res) {
  const authorization = req.headers.authorization || '';
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  const suppliedSecret = match ? match[1] : '';

  const secretMatches = verifyGatewaySecret(suppliedSecret);

  console.info('[Sora Gateway auth diagnostic]', {
    expectedSecretConfigured: Boolean(env.soraGatewaySecret),
    authorizationHeaderPresent: Boolean(authorization),
    bearerTokenPresent: Boolean(suppliedSecret),
    secretMatches
  });

  if (!secretMatches) {
    throw unauthorized();
  }

  const validation = gatewaySchema.safeParse(req.body);

  if (!validation.success) {
    throw Object.assign(new Error('Invalid Sora gateway request.'), {
      status: 400,
      code: 'INVALID_GATEWAY_REQUEST'
    });
  }

  const { messages, max_tokens, temperature } = validation.data;

  const completion = await createChatCompletionWithFallback({
    model: env.openaiModel,
    messages,
    max_tokens,
    temperature
  });

  return res.json({
    success: true,
    completion
  });
}
