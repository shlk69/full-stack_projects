import mongoose from "mongoose";

import { Environment } from "../models/environment.model.js";
import { Project } from "../models/project.model.js";
import { Organization } from "../models/organization.model.js";
import { GatewayError } from "../models/gateway-error.model.js";

export const getGatewayErrors = async (req, res, next) => {
    try {
        const { environmentId } = req.params;

        if (!mongoose.Types.ObjectId.isValid(environmentId)) {
            return res.status(400).json({
                success: false,
                message: "Invalid environment ID",
            });
        }

        const environment = await Environment.findById(environmentId);

        if (!environment) {
            return res.status(404).json({
                success: false,
                message: "Environment not found",
            });
        }

        const project = await Project.findById(environment.projectId);

        if (!project) {
            return res.status(404).json({
                success: false,
                message: "Project not found",
            });
        }

        const organization = await Organization.findById(
            project.organizationId
        );

        if (!organization) {
            return res.status(404).json({
                success: false,
                message: "Organization not found",
            });
        }

        const userId = req.user.id.toString();

        const isOwner =
            organization.owner.toString() === userId;

        const isMember = organization.members.some(
            (member) => member.userId.toString() === userId
        );

        if (!isOwner && !isMember) {
            return res.status(403).json({
                success: false,
                message: "You are not authorized to access these errors",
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
            environmentId: environment._id,
        };

        if (req.query.errorType) {
            const allowedTypes = [
                "AUTHENTICATION",
                "RATE_LIMIT",
                "ROUTING",
                "UPSTREAM",
                "TIMEOUT",
                "INTERNAL",
            ];

            if (!allowedTypes.includes(req.query.errorType)) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid error type",
                });
            }

            filter.errorType = req.query.errorType;
        }

        const [errors, totalErrors] = await Promise.all([
            GatewayError.find(filter)
                .sort({ createdAt: -1 })
                .skip((page - 1) * limit)
                .limit(limit)
                .select("-__v")
                .lean(),

            GatewayError.countDocuments(filter),
        ]);

        return res.status(200).json({
            success: true,
            data: errors,
            pagination: {
                currentPage: page,
                limit,
                totalErrors,
                totalPages: Math.ceil(totalErrors / limit),
            },
        });
    } catch (error) {
        console.log('Error while getting gateway errors :', error.message)
        return res.status(500).json({message:'Unable to get gateway errors'})
    }
};