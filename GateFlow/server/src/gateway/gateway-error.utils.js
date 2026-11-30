
// src/middleware/upstream-proxy.middleware.js

import axios from "axios";

import {
    resolveAndPinUpstream,
    UpstreamSecurityError,
} from "../utils/ssrf-protection.utils.js";

import { logGatewayError } from "../gateway/gateway-error.utils.js";

const BLOCKED_REQUEST_HEADERS = new Set([
    "host",
    "connection",
    "content-length",
    "transfer-encoding",
    "upgrade",
    "proxy-authorization",
    "proxy-connection",
    "keep-alive",
    "te",
    "trailer",
    "x-api-key",
]);

const BLOCKED_RESPONSE_HEADERS = new Set([
    "connection",
    "content-length",
    "content-encoding",
    "transfer-encoding",
    "upgrade",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "te",
    "trailer",
]);

const buildUpstreamUrl = (baseUrl, upstreamPath) => {
    const url = new URL(baseUrl);

    const basePath = url.pathname.replace(/\/+$/, "");
    const requestPath = (upstreamPath || "/").replace(/^\/+/, "");

    url.pathname = `${basePath}/${requestPath}`.replace(/\/+/g, "/");

    return url;
};

const getForwardedHeaders = (headers) => {
    const forwardedHeaders = {};

    for (const [key, value] of Object.entries(headers || {})) {
        if (!BLOCKED_REQUEST_HEADERS.has(key.toLowerCase())) {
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
            message: "Upstream server timed out",
            errorCode: "UPSTREAM_TIMEOUT",
            errorType: "UPSTREAM_TIMEOUT",
        };
    }

    const networkErrorCodes = [
        "ECONNREFUSED",
        "ECONNRESET",
        "ENOTFOUND",
        "EAI_AGAIN",
        "EHOSTUNREACH",
        "ENETUNREACH",
        "EPIPE",
    ];

    if (networkErrorCodes.includes(error.code)) {
        return {
            statusCode: 502,
            message: "Unable to connect to upstream server",
            errorCode: "UPSTREAM_CONNECTION_ERROR",
            errorType: "UPSTREAM_CONNECTION_ERROR",
        };
    }

    return {
        statusCode: 502,
        message: "Upstream request failed",
        errorCode: "UPSTREAM_ERROR",
        errorType: "UPSTREAM_ERROR",
    };
};

export const upstreamProxyMiddleware = async (req, res) => {
    let connection;

    try {
        const apiConfiguration = req.apiConfiguration;

        if (!apiConfiguration?.baseUrl) {
            await logGatewayError({
                req,
                errorCode: "UPSTREAM_CONFIG_MISSING",
                errorType: "UPSTREAM_CONFIGURATION_ERROR",
                message: "Upstream configuration is missing",
                statusCode: 500,
            });

            return res.status(500).json({
                success: false,
                message: "Upstream configuration is missing",
            });
        }

        const upstreamUrl = buildUpstreamUrl(
            apiConfiguration.baseUrl,
            req.upstreamPath || req.path
        );

        connection = await resolveAndPinUpstream(
            upstreamUrl.toString()
        );

        const configuredTimeout = Number(apiConfiguration.timeoutMs);

        const timeout =
            Number.isFinite(configuredTimeout) &&
                configuredTimeout > 0
                ? configuredTimeout
                : 10000;

        const response = await axios.request({
            url: connection.url.toString(),
            method: req.method,
            headers: getForwardedHeaders(req.headers),
            params: req.query,

            data: ["GET", "HEAD"].includes(req.method.toUpperCase())
                ? undefined
                : req.body,

            httpAgent: connection.httpAgent,
            httpsAgent: connection.httpsAgent,

            maxRedirects: 0,
            proxy: false,
            timeout,
            responseType: "arraybuffer",

            validateStatus: () => true,
        });

        // Block upstream redirects.
        if (response.status >= 300 && response.status < 400) {
            await logGatewayError({
                req,
                errorCode: "UPSTREAM_REDIRECT_BLOCKED",
                errorType: "UPSTREAM_REDIRECT",
                message: "Upstream redirect was blocked",
                statusCode: 502,
                upstreamStatusCode: response.status,
            });

            return res.status(502).json({
                success: false,
                message: "Upstream redirects are not supported",
                errorType: "UPSTREAM_REDIRECT_BLOCKED",
            });
        }

        // Log upstream server errors (5xx).
        if (response.status >= 500) {
            await logGatewayError({
                req,
                errorCode: "UPSTREAM_SERVER_ERROR",
                errorType: "UPSTREAM_SERVER_ERROR",
                message: "Upstream server returned an error",
                statusCode: response.status,
                upstreamStatusCode: response.status,
            });
        }

        const responseHeaders = getSafeResponseHeaders(
            response.headers
        );

        res.status(response.status);

        for (const [key, value] of Object.entries(responseHeaders)) {
            res.setHeader(key, value);
        }

        return res.send(response.data);

    } catch (error) {
        // SSRF security rejection.
        if (error instanceof UpstreamSecurityError) {
            await logGatewayError({
                req,
                errorCode: "SSRF_BLOCKED",
                errorType: "SSRF_BLOCKED",
                message: "Upstream destination was blocked by security validation",
                statusCode: 403,
            });

            return res.status(403).json({
                success: false,
                message: "Upstream destination is not allowed",
                errorType: "SSRF_BLOCKED",
            });
        }

        const classifiedError = classifyUpstreamError(error);

        await logGatewayError({
            req,
            errorCode: classifiedError.errorCode,
            errorType: classifiedError.errorType,
            message: classifiedError.message,
            statusCode: classifiedError.statusCode,
        });

        return res.status(classifiedError.statusCode).json({
            success: false,
            message: classifiedError.message,
            errorType: classifiedError.errorType,
        });

    } finally {
        connection?.destroy();
    }
};
