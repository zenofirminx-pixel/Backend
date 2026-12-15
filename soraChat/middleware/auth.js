import { auth, requireFirebase } from "../config/firebase.js";

export async function requireUser(req, res, next) {
  try {
    requireFirebase();
    const header = req.headers.authorization || "";
    const match = header.match(/^Bearer\s+(.+)$/i);
    if (!match) return res.status(401).json({ error: "Authentication required." });
    const decoded = await auth.verifyIdToken(match[1]);
    req.user = { uid: decoded.uid };
    return next();
  } catch (error) {
    return res.status(error.status || 401).json({
      error: error.status ? error.message : "Invalid or expired authentication token.",
      code: error.code || "UNAUTHORIZED"
    });
  }
}
