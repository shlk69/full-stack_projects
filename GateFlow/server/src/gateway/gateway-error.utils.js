
import { GatewayError } from "../models/gateway-error.model.js";

export const logGatewayError = async ({
    req,
    errorCode,
    errorType,
    message,
    statusCode,
    upstreamStatusCode = null,
}) => {
    try {
        await GatewayError.create({
            requestId: req.requestId || "unknown",

            environmentId: req.environment?._id || null,
            apiKeyId: req.apiKey?.id || null,
            apiConfigurationId: req.apiConfiguration?._id || null,

            errorCode,
            errorType,
            message,
            statusCode,
            upstreamStatusCode,
        });
    } catch (error) {
        console.error(
            "Failed to save gateway error:",
            error.message
        );
    }
};
