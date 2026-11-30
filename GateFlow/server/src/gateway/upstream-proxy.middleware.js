
// src/gateway/upstream-proxy.middleware.js

import axios from "axios";
import { pipeline } from "node:stream/promises";

import {
    resolveAndPinUpstream,
    UpstreamSecurityError,
} from "../utils/ssrf-protection.utils.js";

import { logGatewayError } from "./gateway-error.utils.js";

import {
    recordCircuitSuccess,
    recordCircuitFailure,
} from "./circuit-breaker.utils.js";

const HOP_BY_HOP_HEADERS = new Set([
    "connection",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "te",
    "trailer",
    "transfer-encoding",
    "upgrade",
    "host",
    "content-length",
    "x-api-key",
]);

const BLOCKED_RESPONSE_HEADERS = new Set([
    ...HOP_BY_HOP_HEADERS,
    "content-encoding",
]);

const updateCircuitSafely = async (
    operation,
    apiConfigurationId,
    permitState
) => {
    if (
        !apiConfigurationId ||
        !["CLOSED", "HALF_OPEN"].includes(permitState)
    ) {
        return;
    }

    try {
        await operation(
            apiConfigurationId.toString(),
            permitState
        );
    } catch (error) {
        console.error("Circuit breaker update failed:", error.message);
    }
};

const buildUpstreamUrl = (baseUrl, upstreamPath, originalUrl) => {
    const url = new URL(baseUrl);

    const basePath = url.pathname.replace(/\/+$/, "");

    const path = (upstreamPath || "/").startsWith("/")
        ? (upstreamPath || "/")
        : `/${upstreamPath}`;

    url.pathname = `${basePath}${path}`.replace(/\/+/g, "/");

    // Preserve the original query string.
    const queryIndex = originalUrl.indexOf("?");

    if (queryIndex !== -1) {
        url.search = originalUrl.slice(queryIndex);
    }

    return url;
};

const getForwardHeaders = (headers) => {
    const forwardedHeaders = {};

    for (const [key, value] of Object.entries(headers || {})) {
        if (!HOP_BY_HOP_HEADERS.has(key.toLowerCase())) {
            forwardedHeaders[key] = value;
        }
    }

    return forwardedHeaders;
};

const getSafeResponseHeaders = (headers) => {
    const safeHeaders = {};

    for (const [key, value] of Object.entries(headers || {})) {
        if (!BLOCKED_RESPONSE_HEADERS.has(key.toLowerCase())) {
            safeHeaders[key] = value;
        }
    }

    return safeHeaders;
};

const classifyUpstreamError = (error) => {
    if (
        error.code === "ECONNABORTED" ||
        error.code === "ETIMEDOUT"
    ) {
        return {
            statusCode: 504,
            errorCode: "UPSTREAM_TIMEOUT",
            errorType: "TIMEOUT",
            message: "Upstream server timed out",
        };
    }

    const networkErrors = [
        "ECONNREFUSED",
        "ECONNRESET",
        "ENOTFOUND",
        "EAI_AGAIN",
        "EHOSTUNREACH",
        "ENETUNREACH",
        "EPIPE",
    ];

    if (networkErrors.includes(error.code)) {
        return {
            statusCode: 502,
            errorCode: "UPSTREAM_UNAVAILABLE",
            errorType: "UPSTREAM",
            message: "Upstream server is unavailable",
        };
    }

    return {
        statusCode: 502,
        errorCode: "UPSTREAM_REQUEST_FAILED",
        errorType: "UPSTREAM",
        message: "Unable to process upstream request",
    };
};

export const upstreamProxyMiddleware = async (req, res) => {
    let connection;

    const apiConfiguration = req.apiConfiguration;
    const apiConfigurationId = apiConfiguration?._id;

    try {
        if (!apiConfiguration?.baseUrl || req.upstreamPath === undefined) {
            await logGatewayError({
                req,
                errorCode: "UPSTREAM_CONFIG_MISSING",
                errorType: "INTERNAL",
                message: "Upstream configuration is incomplete",
                statusCode: 500,
            });

            return res.status(500).json({
                success: false,
                message: "Upstream configuration is incomplete",
            });
        }

        const upstreamUrl = buildUpstreamUrl(
            apiConfiguration.baseUrl,
            req.upstreamPath,
            req.originalUrl
        );

        // Validate and pin the destination for this request.
        connection = await resolveAndPinUpstream(
            upstreamUrl.toString()
        );

        const configuredTimeout = Number(apiConfiguration.timeoutMs);

        const timeout =
            Number.isFinite(configuredTimeout) && configuredTimeout > 0
                ? configuredTimeout
                : 10000;

        const upstreamResponse = await axios.request({
            method: req.method,
            url: connection.url.toString(),
            headers: getForwardHeaders(req.headers),

            // req.body assumes Express has already parsed the request body.
            data: ["GET", "HEAD"].includes(req.method.toUpperCase())
                ? undefined
                : req.body,

            httpAgent: connection.httpAgent,
            httpsAgent: connection.httpsAgent,

            timeout,
            responseType: "stream",

            // Never follow redirects.
            maxRedirects: 0,

            // Do not bypass the pinned connection through environment proxies.
            proxy: false,

            // Let GateFlow handle all upstream HTTP status codes.
            validateStatus: () => true,

            maxBodyLength: 10 * 1024 * 1024,
            maxContentLength: 10 * 1024 * 1024,
        });

        // Redirects are rejected, not forwarded to clients.
        if (
            upstreamResponse.status >= 300 &&
            upstreamResponse.status < 400
        ) {
            upstreamResponse.data.destroy();

            await logGatewayError({
                req,
                errorCode: "UPSTREAM_REDIRECT_BLOCKED",
                errorType: "UPSTREAM",
                message: "Upstream redirect was blocked",
                statusCode: 502,
                upstreamStatusCode: upstreamResponse.status,
            });

            return res.status(502).json({
                success: false,
                message: "Upstream redirects are not supported",
                errorCode: "UPSTREAM_REDIRECT_BLOCKED",
            });
        }

        // Upstream 5xx is a failure.
        // An upstream 4xx still means the upstream is reachable.
        if (upstreamResponse.status >= 500) {
            await updateCircuitSafely(
                recordCircuitFailure,
                apiConfigurationId,
                req.circuitBreaker?.state
            );

            await logGatewayError({
                req,
                errorCode: "UPSTREAM_SERVER_ERROR",
                errorType: "UPSTREAM",
                message: "Upstream server returned an error",
                statusCode: upstreamResponse.status,
                upstreamStatusCode: upstreamResponse.status,
            });
        } else {
            await updateCircuitSafely(
                recordCircuitSuccess,
                apiConfigurationId,
                req.circuitBreaker?.state
            );
        }

        const responseHeaders = getSafeResponseHeaders(
            upstreamResponse.headers
        );

        res.status(upstreamResponse.status);
        res.set(responseHeaders);

        // Stream the response instead of buffering the entire payload.
        await pipeline(upstreamResponse.data, res);

    } catch (error) {
        if (res.headersSent) {
            res.destroy(error);
            return;
        }

        // Security rejection is not an upstream availability failure.
        if (error instanceof UpstreamSecurityError) {
            await logGatewayError({
                req,
                errorCode: "SSRF_BLOCKED",
                errorType: "UPSTREAM",
                message: "Upstream destination blocked by security validation",
                statusCode: 403,
            });

            return res.status(403).json({
                success: false,
                message: "Upstream destination is not allowed",
                errorCode: "SSRF_BLOCKED",
            });
        }

        const errorDetails = classifyUpstreamError(error);

        await updateCircuitSafely(
            recordCircuitFailure,
            apiConfigurationId,
            req.circuitBreaker?.state
        );

        await logGatewayError({
            req,
            ...errorDetails,
        });

        return res.status(errorDetails.statusCode).json({
            success: false,
            message: errorDetails.message,
            errorCode: errorDetails.errorCode,
            requestId: req.requestId,
        });

    } finally {
        connection?.destroy();
    }
};
