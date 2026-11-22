import cookieParser from 'cookie-parser'
import express from "express";
import cors from "cors";
import helmet from "helmet";
import authRouter from "./routes/auth.routes.js";
import orgRouter from './routes/organization.routes.js'
import projectRouter from "./routes/project.routes.js";
import environmenRouter from './routes/environment.routes.js'
import apiConfigRouter from './routes/api-configuration.routes.js'
import apiKeyRouter from './routes/api-key.routes.js'
import gatewayRouter from './gateway/gateway.routes.js'
import analyticsRouter from './routes/analytics.routes.js'
import requestLogRouter from './routes/request-log.routes.js'
import gatewayErrorRouter from './routes/gateway-error.routes.js'




export const app = express();

app.use(helmet());
app.use(cors({
    origin: process.env.CLIENT_ORIGIN || "http://localhost:5173",
}));
app.use(cookieParser())
app.use(express.json({ limit: "100kb" }));

app.get("/api/v1/health", (req, res) => {
    res.status(200).json({
        success: true,
        message: "GateFlow API is running",
    });
});


app.use("/api/v1/auth", authRouter);
app.use("/api/v1/organizations", orgRouter);
app.use("/api/v1", projectRouter);
app.use("/api/v1", environmenRouter);
app.use("/api/v1", apiConfigRouter);
app.use("/api/v1", apiKeyRouter);
app.use("/api/v1", apiKeyRouter);
app.use("/gateway", gatewayRouter)
app.use("/api/v1", analyticsRouter);
app.use("/api/v1", requestLogRouter);
app.use("/api/v1", gatewayErrorRouter);

app.get("/", (req, res) => {
    res.status(200).send("GateFlow server is live");
});
