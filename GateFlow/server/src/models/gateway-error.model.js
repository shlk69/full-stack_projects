
import mongoose from "mongoose";

const gatewayErrorSchema = new mongoose.Schema(
    {
        requestId: {
            type: String,
            required: true,
            index: true,
        },

        environmentId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Environment",
            default: null,
        },

        apiKeyId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "ApiKey",
            default: null,
        },

        apiConfigurationId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "ApiConfiguration",
            default: null,
        },

        errorCode: {
            type: String,
            required: true,
        },

        errorType: {
            type: String,
            enum: [
                "AUTHENTICATION",
                "RATE_LIMIT",
                "ROUTING",
                "UPSTREAM",
                "TIMEOUT",
                "INTERNAL",
                "UPSTREAM_CONFIGURATION_ERROR",
                "UPSTREAM_TIMEOUT",
                "UPSTREAM_CONNECTION_ERROR",
                "UPSTREAM_ERROR",
                "UPSTREAM_REDIRECT",
                "UPSTREAM_SERVER_ERROR",
                "SSRF_BLOCKED",
            ],
            required: true,
        },

        message: {
            type: String,
            required: true,
            maxlength: 300,
        },

        statusCode: {
            type: Number,
            required: true,
        },

        upstreamStatusCode: {
            type: Number,
            default: null,
        },

        createdAt: {
            type: Date,
            default: Date.now,
            expires: 60 * 60 * 24 * 30,
        },
    }
);

gatewayErrorSchema.index({ environmentId: 1, createdAt: -1 });
gatewayErrorSchema.index({ errorType: 1, createdAt: -1 });

export const GatewayError = mongoose.model(
    "GatewayError",
    gatewayErrorSchema
);
