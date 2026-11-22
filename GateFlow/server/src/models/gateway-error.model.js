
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
