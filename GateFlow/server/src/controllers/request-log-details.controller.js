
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

// GET /api/v1/environments/:environmentId/logs/:requestId
export const getRequestLogDetails = async (req, res, next) => {
    try {
        const { environmentId, requestId } = req.params;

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

        const log = await ApiRequestLog.findOne({
            environmentId: context.environment._id,
            requestId,
        })
            .select(
                "requestId apiKeyId apiConfigurationId method path statusCode durationMs responseSize clientAborted createdAt"
            )
            .lean();

        if (!log) {
            return res.status(404).json({
                success: false,
                message: "Request log not found",
            });
        }

        return res.status(200).json({
            success: true,
            data: log,
        });
    } catch (error) {
        console.log('error while getting  request log details :', error.message)
        return res.status(500).json({ message: 'Unable to get request log details' })    }
};
