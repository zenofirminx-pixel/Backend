import { env } from './env.js';

function gatewayError(message, status, code) {
  return Object.assign(new Error(message), {
    status,
    code
  });
}

export async function createSoraCompletion(params) {
  if (!env.palSoraGatewayUrl || !env.palSoraGatewaySecret) {
    throw gatewayError(
      'The Pal AI gateway is not configured.',
      503,
      'SORA_GATEWAY_NOT_CONFIGURED'
    );
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 50000);

  try {
    const response = await fetch(env.palSoraGatewayUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${env.palSoraGatewaySecret}`
      },
      body: JSON.stringify({
        messages: params.messages,
        max_tokens: params.max_tokens,
        temperature: params.temperature
      }),
      signal: controller.signal
    });

    const result = await response.json().catch(() => null);

    if (!response.ok || !result?.completion) {
      throw gatewayError(
        result?.message || result?.error || 'Pal AI gateway request failed.',
        response.status || 502,
        result?.code || 'SORA_GATEWAY_ERROR'
      );
    }

    return result.completion;
  } catch (error) {
    if (error.name === 'AbortError') {
      throw gatewayError(
        'Pal AI gateway timed out.',
        504,
        'SORA_GATEWAY_TIMEOUT'
      );
    }

    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

// Lit la réponse de la passerelle morceau par morceau (SSE).
export async function streamSoraCompletion(params, { onDelta, signal } = {}) {
  if (!env.palSoraGatewayUrl || !env.palSoraGatewaySecret) {
    throw gatewayError('The Pal AI gateway is not configured.', 503, 'SORA_GATEWAY_NOT_CONFIGURED');
  }

  const timeout = AbortSignal.timeout(55000);
  const response = await fetch(env.palSoraGatewayUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${env.palSoraGatewaySecret}`
    },
    body: JSON.stringify({
      messages: params.messages,
      max_tokens: params.max_tokens,
      temperature: params.temperature,
      stream: true
    }),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout
  });

  if (!response.ok || !response.headers.get('content-type')?.includes('text/event-stream')) {
    const result = await response.json().catch(() => null);
    throw gatewayError(
      result?.message || result?.error || 'Pal AI gateway request failed.',
      response.ok ? 502 : response.status,
      result?.code || 'SORA_GATEWAY_ERROR'
    );
  }

  const decoder = new TextDecoder();
  let buffer = '';
  let reply = '';

  for await (const bytes of response.body) {
    buffer += decoder.decode(bytes, { stream: true });
    const events = buffer.split('\n\n');
    buffer = events.pop(); // dernier événement peut-être incomplet

    for (const event of events) {
      if (!event.startsWith('data: ')) continue;
      const data = JSON.parse(event.slice(6));
      if (data.error) throw gatewayError(data.error, 502, 'SORA_STREAM_ERROR');
      if (data.delta) {
        reply += data.delta;
        onDelta?.(data.delta);
      }
      if (data.done) return reply;
    }
  }

  throw gatewayError('The answer was interrupted.', 502, 'SORA_STREAM_INTERRUPTED');
}
