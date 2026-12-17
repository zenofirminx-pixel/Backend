import {
  getMessages,
  listConversations,
  sendMessage,
  createBranch,
  setConversationEphemeral,
  searchConversation,
  deleteConversation,
  createConversationShare,
  getSharedConversation
} from "../services/chatService.js";

export async function chat(req, res, next) {
  try {
    res.json(await sendMessage({ uid: req.user.uid, ...req.body }));
  } catch (error) {
    next(error);
  }
}

export async function conversations(req, res, next) {
  try {
    res.json({ conversations: await listConversations(req.user.uid) });
  } catch (error) {
    next(error);
  }
}

export async function messages(req, res, next) {
  try {
    const result = await getMessages(req.user.uid, req.params.conversationId);
    if (!result) return res.status(404).json({ error: "Conversation not found." });
    return res.json({ messages: result });
  } catch (error) {
    next(error);
  }
}

export async function branch(req, res, next) {
  try {
    const result = await createBranch(req.user.uid, req.params.conversationId);
    if (!result) return res.status(404).json({ error: "Conversation not found." });
    res.status(201).json(result);
  } catch (error) {
    next(error);
  }
}

export async function share(req, res, next) {
  try {
    const result = await createConversationShare(req.user.uid, req.params.conversationId);
    if (!result) return res.status(404).json({ error: "Conversation not found." });
    res.status(201).json(result);
  } catch (error) {
    next(error);
  }
}

export async function ephemeral(req, res, next) {
  try {
    const result = await setConversationEphemeral(
      req.user.uid,
      req.params.conversationId,
      req.body.enabled
    );

    if (!result) return res.status(404).json({ error: "Conversation not found." });

    res.json({ success: true, enabled: req.body.enabled, expirationHours: 24 });
  } catch (error) {
    next(error);
  }
}

export async function search(req, res, next) {
  try {
    const result = await searchConversation(
      req.user.uid,
      req.params.conversationId,
      req.query.q
    );

    if (!result) return res.status(404).json({ error: "Conversation not found." });

    res.json({ messages: result, results: result });
  } catch (error) {
    next(error);
  }
}

export async function removeConversation(req, res, next) {
  try {
    const result = await deleteConversation(req.user.uid, req.params.conversationId);

    if (!result) return res.status(404).json({ error: "Conversation not found." });

    res.json({ success: true });
  } catch (error) {
    next(error);
  }
}

export async function sharedConversation(req, res, next) {
  try {
    const result = await getSharedConversation(req.params.token);

    if (!result) return res.status(404).json({ error: "Shared conversation not found." });

    res.json(result);
  } catch (error) {
    next(error);
  }
}
