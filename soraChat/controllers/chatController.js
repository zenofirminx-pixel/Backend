import { getMessages, listConversations, sendMessage } from "../services/chatService.js";

export async function chat(req, res, next) {
  try {
    const result = await sendMessage({ uid: req.user.uid, ...req.body });
    res.json(result);
  } catch (error) { next(error); }
}
export async function conversations(req, res, next) {
  try { res.json({ conversations: await listConversations(req.user.uid) }); }
  catch (error) { next(error); }
}
export async function messages(req, res, next) {
  try {
    const result = await getMessages(req.user.uid, req.params.conversationId);
    if (!result) return res.status(404).json({ error: "Conversation not found." });
    return res.json({ messages: result });
  } catch (error) { return next(error); }
}
