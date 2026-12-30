import { chatWithPal, getConversationHistory } from '../services/assistantService.js';
import { success, asyncHandler } from '../utils/http.js';
// Même format d'événements que Sora Chat : {delta}, puis {done} ou {error}.
async function streamChat(data, res) {
  const send = (event) => {
    if (res.destroyed) return;
    if (!res.headersSent) {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        'X-Accel-Buffering': 'no'
      });
    }
    res.write(`data: ${JSON.stringify(event)}\n\n`);
  };

  try {
    const result = await chatWithPal(data, { onDelta: (delta) => send({ delta }) });
    send({ done: true, conversationId: result.conversationId, reply: result.reply });
    res.end();
  } catch (error) {
    // Rien n'a encore été envoyé : réponse d'erreur habituelle.
    if (!res.headersSent) throw error;
    console.error('[Pal Assistant stream]', error.message);
    send({ error: 'La réponse a été interrompue.' });
    res.end();
  }
}

export const chat = asyncHandler(async (req, res) => {
  const data = { uid: req.user.uid, ...req.body };

  // L'application demande le streaming avec cet en-tête.
  if (req.headers.accept?.includes('text/event-stream')) {
    return streamChat(data, res);
  }

  const result = await chatWithPal(data);
  return success(res, result);
});

export const history = asyncHandler(async (req, res) => {
  const result = await getConversationHistory(req.user.uid);
  return success(res, result);
});
