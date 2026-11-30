
// src/gateway/circuit-breaker.middleware.js

import { acquireCircuitPermit } from "./circuit-breaker.utils.js";
import { logGatewayError } from "./gateway-error.utils.js";

export const circuitBreakerMiddleware = async (req, res, next) => {
    try {
        const apiConfigurationId = req.apiConfiguration?._id;

        if (!apiConfigurationId) {
            return res.status(500).json({
                success: false,
                message: "API configuration is missing",
            });
        }

        const permit = await acquireCircuitPermit(
            apiConfigurationId.toString()
        );

        if (!permit.allowed) {
            await logGatewayError({
                req,
                errorCode: "CIRCUIT_BREAKER_OPEN",
                errorType: "UPSTREAM",
                message: "Request rejected because upstream circuit is unavailable",
                statusCode: 503,
            });

            return res.status(503).json({
                success: false,
                message: "Upstream service is temporarily unavailable",
                errorType: "CIRCUIT_BREAKER_OPEN",
                circuitState: permit.state,
            });
        }

        req.circuitBreaker = {
            state: permit.state,
        };

        return next();
    } catch (error) {
        // Fail open if Redis is unavailable.
        // The gateway continues serving requests, but circuit protection
        // is temporarily unavailable.
        console.error("Circuit breaker Redis error:", error.message);

        req.circuitBreaker = {
            state: "BYPASSED",
        };

        return next();
    }
};
