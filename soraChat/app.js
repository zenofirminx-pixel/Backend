import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { env } from "./config/env.js";
import chatRoutes from "./routes/chatRoutes.js";
import { errorHandler, notFound } from "./middleware/errors.js";

const app = express();
app.set("trust proxy", 1);
app.disable("x-powered-by");
app.use(helmet());
app.use(cors({
  origin(origin, callback) {
    if (!origin || !env.corsOrigins.length || env.corsOrigins.includes(origin)) return callback(null, true);
    return callback(new Error("Origin not allowed by SoraChat CORS policy."));
  },
  credentials: true
}));
app.use(express.json({ limit: "5mb" }));
app.get("/api/sora/health", (_req, res) => res.json({ status: "ok", service: "sorachat" }));
app.use("/api/sora", rateLimit({
  windowMs: 60_000, limit: env.rateLimitMax,
  standardHeaders: "draft-7", legacyHeaders: false
}), chatRoutes);
app.use(notFound);
app.use(errorHandler);
export default app;
