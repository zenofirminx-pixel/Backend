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
  temperature: z.number().min(0).max(1.5),
  stream: z.boolean().optional()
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

// Envoie la réponse morceau par morceau (Server-Sent Events).
async function streamCompletion(res, params) {
  // Une erreur ici (clé, quota...) reste une réponse JSON normale.
  const completion = await createChatCompletionWithFallback({
    model: env.openaiModel,
    ...params,
    stream: true
  });

  // Arrête la génération si le client se déconnecte.
  let clientGone = false;
  res.on('close', () => {
    if (res.writableEnded) return;
    clientGone = true;
    completion.controller.abort();
  });

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    'X-Accel-Buffering': 'no'
  });
  const send = (data) => res.write(`data: ${JSON.stringify(data)}\n\n`);

  try {
    let finished = false;
    for await (const chunk of completion) {
      const choice = chunk.choices?.[0];
      if (chunk.error || choice?.finish_reason === 'error') throw new Error('Stream error');
      if (choice?.delta?.content) send({ delta: choice.delta.content });
      if (choice?.finish_reason) finished = true;
    }
    if (!finished) throw new Error('Stream interrupted');
    send({ done: true });
  } catch (error) {
    console.error('[Sora Gateway stream]', error.message);
    if (!clientGone) send({ error: 'La génération a été interrompue.' });
  }

  res.end();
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

  const { messages, max_tokens, temperature, stream } = validation.data;

  if (stream) {
    return streamCompletion(res, { messages, max_tokens, temperature });
  }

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
