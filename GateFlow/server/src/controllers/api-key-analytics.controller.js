
import mongoose from "mongoose";

import { Environment } from "../models/environment.model.js";
import { Project } from "../models/project.model.js";
import { Organization } from "../models/organization.model.js";
import { ApiKey } from "../models/api-key.model.js";
import { ApiRequestLog } from "../models/api-request-log.model.js";

const getEnvironmentContext = async (environmentId, userId) => {
    if (!mongoose.Types.ObjectId.isValid(environmentId)) {
        return { error: "Invalid environment ID", status: 400 };
    }

    const environment = await Environment.findById(environmentId);

    if (!environment) {
        return { error: "Environment not found", status: 404 };
    }

    const project = await Project.findById(environment.projectId);

    if (!project) {
        return { error: "Project not found", status: 404 };
    }

    const organization = await Organization.findById(
        project.organizationId
    );

    if (!organization) {
        return { error: "Organization not found", status: 404 };
    }

    const isOwner =
        organization.owner.toString() === userId.toString();

    const isMember = organization.members.some(
        (member) => member.userId.toString() === userId.toString()
    );

    if (!isOwner && !isMember) {
        return {
            error: "You are not authorized to access this environment",
            status: 403,
        };
    }

    return { environment };
};

const getDateRange = (query) => {
    const now = new Date();

    const defaultStartDate = new Date(now);
    defaultStartDate.setDate(defaultStartDate.getDate() - 6);
    defaultStartDate.setHours(0, 0, 0, 0);

    const startDate = query.startDate
        ? new Date(query.startDate)
        : defaultStartDate;

    const endDate = query.endDate
        ? new Date(query.endDate)
        : now;

    if (
        Number.isNaN(startDate.getTime()) ||
        Number.isNaN(endDate.getTime()) ||
        startDate > endDate
    ) {
        const error = new Error("Invalid analytics date range");
        error.statusCode = 400;
        throw error;
    }

    return { startDate, endDate };
};

// GET /api/v1/environments/:environmentId/analytics/api-keys
export const getApiKeyUsageAnalytics = async (req, res, next) => {
    try {
        const { environmentId } = req.params;

        const context = await getEnvironmentContext(
            environmentId,
            req.user.id
        );

        if (context.error) {
            return res.status(context.status).json({
                success: false,
                message: context.error,
            });
        }

        const { startDate, endDate } = getDateRange(req.query);

        const requestedLimit = Number.parseInt(req.query.limit, 10) || 10;
        const limit = Math.min(Math.max(requestedLimit, 1), 50);

        // Aggregate request logs by API key.
        const usageData = await ApiRequestLog.aggregate([
            {
                $match: {
                    environmentId: context.environment._id,
                    createdAt: {
                        $gte: startDate,
                        $lte: endDate,
                    },
                    apiKeyId: { $ne: null },
                },
            },
            {
                $group: {
                    _id: "$apiKeyId",

                    totalRequests: { $sum: 1 },

                    successfulRequests: {
                        $sum: {
                            $cond: [
                                {
                                    $and: [
                                        { $gte: ["$statusCode", 200] },
                                        { $lt: ["$statusCode", 300] },
                                    ],
                                },
                                1,
                                0,
                            ],
                        },
                    },

                    failedRequests: {
                        $sum: {
                            $cond: [
                                { $gte: ["$statusCode", 400] },
                                1,
                                0,
                            ],
                        },
                    },

                    averageLatency: {
                        $avg: "$durationMs",
                    },
                },
            },
            {
                $sort: {
                    totalRequests: -1,
                },
            },
            {
                $limit: limit,
            },
        ]);

        // Fetch API key metadata separately.
        const apiKeyIds = usageData.map((item) => item._id);

        const apiKeys = await ApiKey.find({
            _id: { $in: apiKeyIds },
            environmentId: context.environment._id,
        })
            .select("name keyPrefix status")
            .lean();

        const apiKeyMap = new Map(
            apiKeys.map((key) => [key._id.toString(), key])
        );

        const data = usageData.map((item) => {
            const apiKey = apiKeyMap.get(item._id.toString());

            const successRate = item.totalRequests
                ? (item.successfulRequests / item.totalRequests) * 100
                : 0;

            const errorRate = item.totalRequests
                ? (item.failedRequests / item.totalRequests) * 100
                : 0;

            return {
                apiKeyId: item._id,
                name: apiKey?.name ?? "Deleted API key",
                keyPrefix: apiKey?.keyPrefix ?? null,
                status: apiKey?.status ?? "deleted",

                totalRequests: item.totalRequests,
                successfulRequests: item.successfulRequests,
                failedRequests: item.failedRequests,

                successRate: Number(successRate.toFixed(2)),
                errorRate: Number(errorRate.toFixed(2)),

                averageLatency: Number(
                    (item.averageLatency ?? 0).toFixed(2)
                ),
            };
        });

        return res.status(200).json({
            success: true,
            data,
            period: {
                startDate,
                endDate,
            },
        });
    } catch (error) {
        console.log('error while getting key usage analytics :', error.message)
        return res.status(500).json({ message: 'Unable to get key usage analytics' })
    }
};
