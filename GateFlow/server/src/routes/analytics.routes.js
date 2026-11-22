
import express from "express";

import {
    getAnalyticsOverview,
    getAnalyticsTimeseries,
} from "../controllers/analytics.controller.js";

import {
    getApiKeyUsageAnalytics,
} from "../controllers/api-key-analytics.controller.js";

import { authenticateUser } from "../middleware/auth.middleware.js";

const router = express.Router();

router.use(authenticateUser);

router.get(
    "/environments/:environmentId/analytics/overview",
    getAnalyticsOverview
);

router.get(
    "/environments/:environmentId/analytics/timeseries",
    getAnalyticsTimeseries
);

router.get(
    "/environments/:environmentId/analytics/api-keys",
    getApiKeyUsageAnalytics
);

export default router;
