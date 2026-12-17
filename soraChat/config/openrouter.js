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
