export function notFound(_req, res) {
  res.status(404).json({ error: "Route not found." });
}
export function errorHandler(error, _req, res, _next) {
  const status = Number(error.status) || 500;
  if (status >= 500) console.error("[SoraChat]", error.code || "ERROR", error.message);
  res.status(status).json({
    error: status >= 500 && !error.status ? "Internal server error." : error.message,
    code: error.code || "SORACHAT_ERROR"
  });
}
