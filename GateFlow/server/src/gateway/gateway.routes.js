
import express from "express";

import { requestLoggingMiddleware } from "./request-logging.middleware.js";
import { authenticateApiKey } from "./gateway.middleware.js";
import { rateLimitMiddleware } from "./rate-limit.middleware.js";
import { matchApiConfiguration } from "./api-matching.middleware.js";
import { circuitBreakerMiddleware } from "./circuit-breaker.middleware.js";

import { upstreamProxyMiddleware } from "../middleware/upstream-proxy.middleware.js";

const router = express.Router();

router.all(
    "/*",
    requestLoggingMiddleware,
    authenticateApiKey,
    rateLimitMiddleware,
    matchApiConfiguration,
    circuitBreakerMiddleware,
    upstreamProxyMiddleware
);

export default router;
