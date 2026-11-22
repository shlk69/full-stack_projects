
import express from "express";

import { authenticateUser } from "../middleware/auth.middleware.js";
import { getGatewayErrors } from "../controllers/gateway-error.controller.js";

const router = express.Router();

router.use(authenticateUser);

router.get(
    "/environments/:environmentId/errors",
    getGatewayErrors
);

export default router;
