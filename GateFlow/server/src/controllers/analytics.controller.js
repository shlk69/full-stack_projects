
import mongoose from "mongoose";

import { Environment } from "../models/environment.model.js";
import { Project } from "../models/project.model.js";
import { Organization } from "../models/organization.model.js";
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

    const member = organization.members.find(
        (item) => item.userId.toString() === userId.toString()
    );

    if (!isOwner && !member) {
        return {
            error: "You are not authorized to access this environment",
            status: 403,
        };
    }

    return { environment };
};

// GET /api/v1/environments/:environmentId/analytics/overview
export const getAnalyticsOverview = async (req, res, next) => {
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

        const [result] = await ApiRequestLog.aggregate([
            {
                $match: {
                    environmentId: context.environment._id,
                    createdAt: {
                        $gte: startDate,
                        $lte: endDate,
                    },
                },
            },
            {
                $group: {
                    _id: null,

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

                    totalResponseSize: {
                        $sum: "$responseSize",
                    },
                },
            },
        ]);

        const totalRequests = result?.totalRequests ?? 0;
        const successfulRequests = result?.successfulRequests ?? 0;
        const failedRequests = result?.failedRequests ?? 0;

        const successRate = totalRequests
            ? (successfulRequests / totalRequests) * 100
            : 0;

        const errorRate = totalRequests
            ? (failedRequests / totalRequests) * 100
            : 0;

        return res.status(200).json({
            success: true,
            data: {
                totalRequests,
                successfulRequests,
                failedRequests,
                successRate: Number(successRate.toFixed(2)),
                errorRate: Number(errorRate.toFixed(2)),
                averageLatency: Number(
                    (result?.averageLatency ?? 0).toFixed(2)
                ),
                totalResponseSize: result?.totalResponseSize ?? 0,
                period: {
                    startDate,
                    endDate,
                },
            },
        });
    } catch (error) {
        console.log('error while getting analytics overview:', error.message)
        return res.status(500).json({message:'Unable to get analytics overview'})
    }
};

// GET /api/v1/environments/:environmentId/analytics/timeseries
export const getAnalyticsTimeseries = async (req, res, next) => {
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

        const analytics = await ApiRequestLog.aggregate([
            {
                $match: {
                    environmentId: context.environment._id,
                    createdAt: {
                        $gte: startDate,
                        $lte: endDate,
                    },
                },
            },
            {
                $group: {
                    _id: {
                        $dateToString: {
                            format: "%Y-%m-%d",
                            date: "$createdAt",
                        },
                    },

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
                $sort: { _id: 1 },
            },
            {
                $project: {
                    _id: 0,
                    date: "$_id",
                    totalRequests: 1,
                    successfulRequests: 1,
                    failedRequests: 1,
                    averageLatency: {
                        $round: ["$averageLatency", 2],
                    },
                },
            },
        ]);

        return res.status(200).json({
            success: true,
            data: analytics,
        });
    } catch (error) {
        console.log('error while getting analytics time series:', error.message)
        return res.status(500).json({ message: 'Unable to get analytics time series' })    }
};

// Date range helper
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
