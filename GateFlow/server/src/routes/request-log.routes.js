
import express from "express";

import { authenticateUser } from "../middleware/auth.middleware.js";

import {
    getRequestLogs,
} from "../controllers/request-log.controller.js";

import {
    getRequestLogDetails,
} from "../controllers/request-log-details.controller.js";

const router = express.Router();

router.use(authenticateUser);

router.get(
    "/environments/:environmentId/logs",
    getRequestLogs
);

router.get(
    "/environments/:environmentId/logs/:requestId",
    getRequestLogDetails
);

export default router;
