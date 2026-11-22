
import { ApiConfiguration } from "../models/api-configuration.model.js";
import { logGatewayError } from "./gateway-error.utils.js";

export const matchApiConfiguration = async (req, res, next) => {
    try {
        const environmentId = req.environment?._id;

        // 1. Ensure environment authentication exists.
        if (!environmentId) {
            await logGatewayError({
                req,
                errorCode: "ENVIRONMENT_AUTH_REQUIRED",
                errorType: "AUTHENTICATION",
                message: "Environment authentication context is missing",
                statusCode: 401,
            });

            return res.status(401).json({
                success: false,
                message: "Environment authentication required",
                requestId: req.requestId,
            });
        }

        // 2. Get incoming request path and method.
        const requestPath = req.path;
        const requestMethod = req.method.toUpperCase();

        // 3. Fetch active API configurations.
        const configurations = await ApiConfiguration.find({
            environmentId,
            status: "active",
        }).lean();

        // 4. Match path prefixes.
        const matchingConfigurations = configurations
            .filter((config) => {
                const prefix =
                    config.pathPrefix?.replace(/\/+$/, "") || "/";

                if (prefix === "/") {
                    return true;
                }

                return (
                    requestPath === prefix ||
                    requestPath.startsWith(`${prefix}/`)
                );
            })
            .sort((a, b) => {
                const prefixA = a.pathPrefix?.replace(/\/+$/, "") || "/";
                const prefixB = b.pathPrefix?.replace(/\/+$/, "") || "/";

                return prefixB.length - prefixA.length;
            });

        // 5. Handle unmatched routes.
        if (matchingConfigurations.length === 0) {
            await logGatewayError({
                req,
                errorCode: "API_ROUTE_NOT_FOUND",
                errorType: "ROUTING",
                message: "No active API configuration matched the request",
                statusCode: 404,
            });

            return res.status(404).json({
                success: false,
                message: "No API configuration found for this endpoint",
                requestId: req.requestId,
            });
        }

        // 6. Select the longest matching prefix.
        const matchedConfig = matchingConfigurations[0];

        // 7. Validate HTTP method.
        const allowedMethods = (matchedConfig.allowedMethods || []).map(
            (method) => method.toUpperCase()
        );

        if (!allowedMethods.includes(requestMethod)) {
            await logGatewayError({
                req,
                errorCode: "METHOD_NOT_ALLOWED",
                errorType: "ROUTING",
                message: "HTTP method is not allowed by the API configuration",
                statusCode: 405,
            });

            res.set("Allow", allowedMethods.join(", "));

            return res.status(405).json({
                success: false,
                message: "HTTP method not allowed",
                allowedMethods,
                requestId: req.requestId,
            });
        }

        // 8. Remove matched prefix to get upstream path.
        const prefix =
            matchedConfig.pathPrefix?.replace(/\/+$/, "") || "/";

        let upstreamPath;

        if (prefix === "/") {
            upstreamPath = requestPath;
        } else {
            upstreamPath = requestPath.slice(prefix.length) || "/";
        }

        // 9. Attach matched configuration to request.
        req.apiConfiguration = matchedConfig;
        req.upstreamPath = upstreamPath;

        next();
    } catch (error) {
        console.error("API configuration matching error:", error.message);

        // 10. Record internal routing error.
        await logGatewayError({
            req,
            errorCode: "API_MATCHING_FAILED",
            errorType: "INTERNAL",
            message: "An internal error occurred while matching API configuration",
            statusCode: 500,
        });

        return res.status(500).json({
            success: false,
            message: "Unable to match API configuration",
            requestId: req.requestId,
        });
    }
};
