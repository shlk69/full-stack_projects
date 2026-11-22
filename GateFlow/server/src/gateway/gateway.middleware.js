
import crypto from "crypto";
import { ApiKey } from "../models/api-key.model.js";
import { Environment } from "../models/environment.model.js";
import { logGatewayError } from "./gateway-error.utils.js";

export const authenticateApiKey = async (req, res, next) => {
    try {
        const rawKey = req.headers["x-api-key"];

        if (!rawKey) {
            await logGatewayError({
                req,
                errorCode: "MISSING_API_KEY",
                errorType: "AUTHENTICATION",
                message: "API key was not provided",
                statusCode: 401,
            });

            return res.status(401).json({
                success: false,
                message: "API key is required",
                requestId: req.requestId,
            });
        }

        // 2. Validate API key format
        const keyRegex = /^gf_live_[a-f0-9]{64}$/;

        if (!keyRegex.test(rawKey)) {
            await logGatewayError({
                req,
                errorCode: "INVALID_API_KEY_FORMAT",
                errorType: "AUTHENTICATION",
                message: "API key format is invalid",
                statusCode: 401,
            });

            return res.status(401).json({
                success: false,
                message: "Invalid API key",
                requestId: req.requestId,
            });
        }

        const keyHash = crypto
            .createHash("sha256")
            .update(rawKey)
            .digest("hex");

        const apiKey = await ApiKey.findOne({ keyHash });

        if (!apiKey) {
            await logGatewayError({
                req,
                errorCode: "API_KEY_NOT_FOUND",
                errorType: "AUTHENTICATION",
                message: "API key was not recognized",
                statusCode: 401,
            });

            return res.status(401).json({
                success: false,
                message: "Invalid API key",
                requestId: req.requestId,
            });
        }

        // 5. Check API key status
        if (apiKey.status !== "active") {
            await logGatewayError({
                req,
                errorCode: "API_KEY_REVOKED",
                errorType: "AUTHENTICATION",
                message: "API key is not active",
                statusCode: 401,
            });

            return res.status(401).json({
                success: false,
                message: "API key is revoked",
                requestId: req.requestId,
            });
        }

        // 6. Check API key expiration
        if (apiKey.expiresAt && apiKey.expiresAt <= new Date()) {
            await logGatewayError({
                req,
                errorCode: "API_KEY_EXPIRED",
                errorType: "AUTHENTICATION",
                message: "API key has expired",
                statusCode: 401,
            });

            return res.status(401).json({
                success: false,
                message: "API key has expired",
                requestId: req.requestId,
            });
        }

        // 7. Find associated environment
        const environment = await Environment.findById(
            apiKey.environmentId
        );

        if (!environment || environment.status !== "active") {
            await logGatewayError({
                req,
                errorCode: "ENVIRONMENT_UNAVAILABLE",
                errorType: "AUTHENTICATION",
                message: "Associated environment is unavailable",
                statusCode: 403,
            });

            return res.status(403).json({
                success: false,
                message: "Environment is unavailable",
                requestId: req.requestId,
            });
        }
        // 8. Attach gateway context to request
        req.apiKey = {
            id: apiKey._id,
            name: apiKey.name,
            environmentId: apiKey.environmentId,
        };

        req.environment = environment;

        // 9. Update last used timestamp (non-blocking)
        void ApiKey.updateOne(
            { _id: apiKey._id },
            { $set: { lastUsedAt: new Date() } }
        ).catch((error) => {
            console.error("Failed to update API key usage:", error.message);
        });

        next();

    } catch (error) {
        console.error("key auth  error:", error.message);
        return res.status(500).json({
            success: false,
            message: "Unable to authenticate api key",
        });
    }
};
