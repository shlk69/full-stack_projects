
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

    const isMember = organization.members.some(
        (member) => member.userId.toString() === userId.toString()
    );

    if (!isOwner && !isMember) {
        return {
            error: "You are not authorized to access these logs",
            status: 403,
        };
    }

    return { environment };
};

// GET /api/v1/environments/:environmentId/logs
export const getRequestLogs = async (req, res) => {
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

        const page = Math.max(
            Number.parseInt(req.query.page, 10) || 1,
            1
        );

        const limit = Math.min(
            Math.max(Number.parseInt(req.query.limit, 10) || 20, 1),
            100
        );

        const filter = {
            environmentId: context.environment._id,
        };

        // Filter by HTTP method.
        if (req.query.method) {
            const method = req.query.method.toUpperCase();

            const allowedMethods = [
                "GET",
                "POST",
                "PUT",
                "PATCH",
                "DELETE",
                "OPTIONS",
                "HEAD",
            ];

            if (!allowedMethods.includes(method)) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid HTTP method",
                });
            }

            filter.method = method;
        }

        // Filter by status code.
        if (req.query.statusCode !== undefined) {
            const statusCode = Number(req.query.statusCode);

            if (
                !Number.isInteger(statusCode) ||
                statusCode < 100 ||
                statusCode > 599
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid HTTP status code",
                });
            }

            filter.statusCode = statusCode;
        }

        // Filter by API key.
        if (req.query.apiKeyId) {
            if (!mongoose.Types.ObjectId.isValid(req.query.apiKeyId)) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid API key ID",
                });
            }

            filter.apiKeyId = new mongoose.Types.ObjectId(
                req.query.apiKeyId
            );
        }

        // Search by request path.
        if (req.query.path) {
            const escapedPath = req.query.path.replace(
                /[.*+?^${}()|[\]\\]/g,
                "\\$&"
            );

            filter.path = {
                $regex: escapedPath,
                $options: "i",
            };
        }

        // Filter by date.
        if (req.query.startDate || req.query.endDate) {
            const startDate = req.query.startDate
                ? new Date(req.query.startDate)
                : new Date(0);

            const endDate = req.query.endDate
                ? new Date(req.query.endDate)
                : new Date();

            if (
                Number.isNaN(startDate.getTime()) ||
                Number.isNaN(endDate.getTime()) ||
                startDate > endDate
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid date range",
                });
            }

            filter.createdAt = {
                $gte: startDate,
                $lte: endDate,
            };
        }

        const sortOrder = req.query.sort === "oldest" ? 1 : -1;

        const [logs, totalLogs] = await Promise.all([
            ApiRequestLog.find(filter)
                .sort({ createdAt: sortOrder })
                .skip((page - 1) * limit)
                .limit(limit)
                .select(
                    "requestId apiKeyId apiConfigurationId method path statusCode durationMs responseSize clientAborted createdAt"
                )
                .lean(),

            ApiRequestLog.countDocuments(filter),
        ]);

        return res.status(200).json({
            success: true,
            data: logs,
            pagination: {
                currentPage: page,
                limit,
                totalLogs,
                totalPages: Math.ceil(totalLogs / limit),
                hasNextPage: page * limit < totalLogs,
                hasPreviousPage: page > 1,
            },
        });
    } catch (error) {
        console.log('error while getting request logs:', error.message)
        return res.status(500).json({ message: 'Unable to get request logs' })    }
};
