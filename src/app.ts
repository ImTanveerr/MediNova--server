import { toNodeHandler } from "better-auth/node";
import cookieParser from "cookie-parser";
import cors from "cors";
import crypto from "crypto";
import express, { Application, NextFunction, Request, Response } from "express";
import helmet from "helmet";
import path from "path";
import qs from "qs";
import { envVars } from "./app/config/env";
import { auth } from "./app/lib/auth";
import { globalErrorHandler } from "./app/middleware/globalErrorHandler";
import { notFound } from "./app/middleware/notFound";
import { requestId } from "./app/middleware/requestId";
import { HealthRoutes } from "./app/routes/health";
import { apiLimiter } from "./app/middleware/rateLimiter";
import { PaymentController } from "./app/modules/payment/payment.controller";
import { IndexRoutes } from "./app/routes";

const app: Application = express();
app.set("query parser", (str : string) => qs.parse(str));

app.set("view engine", "ejs");
app.set("views",path.resolve(process.cwd(), `src/app/templates`) )

// Behind a hosting proxy (Render, Railway…) the real client IP is in X-Forwarded-For.
if (envVars.NODE_ENV === "production") app.set("trust proxy", 1);

// Request id + one log line per request; must run first so every later log line carries it.
app.use(requestId);

// Health checks: before CORS, auth and rate limits so monitors always reach them.
app.use("/health", HealthRoutes);

// Security headers. The only HTML page (the Google sign-in redirect) runs one inline script,
// allowed through a per-request nonce instead of 'unsafe-inline'.
app.use((_req: Request, res: Response, next: NextFunction) => {
    res.locals.cspNonce = crypto.randomBytes(16).toString("base64");
    next();
});
app.use(helmet({
    contentSecurityPolicy: {
        directives: {
            scriptSrc: ["'self'", (_req, res) => `'nonce-${(res as Response).locals.cspNonce}'`],
            connectSrc: ["'self'", envVars.BETTER_AUTH_URL],
        },
    },
    // The frontend runs on another origin and loads API responses.
    crossOriginResourcePolicy: { policy: "cross-origin" },
}));

app.post("/webhook", express.raw({ type: "application/json" }), PaymentController.handleStripeWebhookEvent)

app.use(cors({
    origin : [envVars.FRONTEND_URL, envVars.BETTER_AUTH_URL, "http://localhost:3000", "http://localhost:5000", "https://medinova-server.onrender.com"],
    credentials : true,
    methods : ["GET", "POST", "PUT", "DELETE", "PATCH"],
    allowedHeaders : ["Content-Type", "Authorization", "X-Request-Id", "Idempotency-Key"],
    exposedHeaders : ["X-Request-Id", "Idempotent-Replayed"]
}))

app.use("/api/auth", toNodeHandler(auth))

// Request bodies: JSON and form fields are capped at 100 KB (files go through Multer, which has
// its own per-route size limits). Larger bodies get a 413 before reaching any route.
const BODY_LIMIT = "100kb";
app.use(express.json({ limit: BODY_LIMIT }));
app.use(express.urlencoded({ extended: true, limit: BODY_LIMIT, parameterLimit: 200 }));
app.use(cookieParser())

app.use("/api/v1", apiLimiter, IndexRoutes);

// Basic route
app.get('/', async (req: Request, res: Response) => {
    res.status(200).json({
        success: true,
        message: 'API is working',
    })
});

app.use(globalErrorHandler)
app.use(notFound)


export default app;