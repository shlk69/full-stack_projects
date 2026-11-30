// src/middleware/upstream-proxy.middleware.js

import axios from "axios";
import { resolveAndPinUpstream,UpstreamSecurityError } from "../utils/ssrf-protection.utils.js";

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

export const upstreamProxyMiddleware = async (req, res) => {
    let connection;

    try {
        const apiConfiguration = req.apiConfiguration;

        if (!apiConfiguration?.baseUrl) {
            return res.status(500).json({
                success: false,
                message: "Upstream configuration is missing",
            });
        }

        const upstreamUrl = buildUpstreamUrl(
            apiConfiguration.baseUrl,
            req.upstreamPath || req.path
        );

        // Resolve, validate and pin the upstream destination on every request.
        connection = await resolveAndPinUpstream(upstreamUrl.toString());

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

            // Do not allow Axios to follow redirects to internal addresses.
            maxRedirects: 0,

            // Do not let environment proxy variables bypass our pinned connection.
            proxy: false,

            timeout: 30000,
            responseType: "arraybuffer",

            // Forward upstream 4xx/5xx responses to the original caller.
            validateStatus: () => true,
        });

        const responseHeaders = getSafeResponseHeaders(response.headers);

        res.status(response.status);

        for (const [key, value] of Object.entries(responseHeaders)) {
            res.setHeader(key, value);
        }

        return res.send(response.data);
    } catch (error) {
        // Keep your existing structured gateway-error logging call here.
        // Log the error category and request metadata, never API keys or secrets.

        const isBlockedDestination =
            error instanceof UpstreamSecurityError;

        return res.status(isBlockedDestination ? 403 : 502).json({
            success: false,
            message: isBlockedDestination
                ? "Upstream destination is not allowed"
                : "Unable to reach upstream server",
        });
    } finally {
        connection?.destroy();
    }
};