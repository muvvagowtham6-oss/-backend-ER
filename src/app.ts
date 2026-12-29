import express from "express";
import helmet from "helmet";
import cors from "cors";
import cookieParser from "cookie-parser";
import rateLimit from "express-rate-limit";
import mongoose from "mongoose";
import swaggerUi from "swagger-ui-express";
import { env } from "./config/env";
import authRoutes from "./modules/auth/auth.routes";
import propertyRoutes from "./modules/properties/property.routes";
import leadRoutes from "./modules/leads/lead.routes";
import forecastRoutes from "./modules/forecasts/forecast.routes";
import localityRoutes from "./modules/localities/locality.routes";
import builderRoutes from "./modules/builders/builder.routes";
import infrastructureRoutes from "./modules/infrastructure/infrastructure.routes";
import reportRoutes from "./modules/reports/report.routes";
import analyticsRoutes from "./modules/analytics/analytics.routes";
import dashboardRoutes from "./modules/admin/dashboard.routes";
import { errorHandler } from "./middleware/errorHandler";
import { Locality } from "./modules/localities/locality.model";

export const app = express();
app.set("trust proxy", 1);
app.use(helmet());
app.use(cors({ origin: [env.frontendUrl], credentials: true }));
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true, limit: "1mb" }));
app.use(cookieParser());
app.use("/api", rateLimit({ windowMs: 60 * 1000, limit: 300, standardHeaders: "draft-7", legacyHeaders: false }));
app.use("/api/auth/login", rateLimit({ windowMs: 15 * 60 * 1000, limit: 10 }));

const openApi = {
  openapi: "3.0.3",
  info: { title: "Elevate Realty API", version: "1.0.0" },
  servers: [{ url: "/api" }],
  paths: {
    "/health": { get: { summary: "Dependency health" } },
    "/auth/login": { post: { summary: "Authenticate a user" } },
    "/properties": { get: { summary: "List properties" }, post: { summary: "Create property" } },
    "/leads/contact": { post: { summary: "Create contact lead" } },
    "/forecast": { get: { summary: "Calculate a verified-data property forecast" } }
  }
};
app.use("/api/docs", swaggerUi.serve, swaggerUi.setup(openApi));

app.get("/api/health", (_req, res) => {
  const connected = mongoose.connection.readyState === 1;
  res.status(connected ? 200 : 503).json({
    success: connected,
    message: "Elevate Realty backend is running",
    database: { status: connected ? "connected" : "disconnected" },
    timestamp: new Date().toISOString()
  });
});

app.use("/api/auth", authRoutes);
app.use("/api/properties", propertyRoutes);
app.use("/api/leads", leadRoutes);
app.use("/api/admin/leads", leadRoutes);
app.use("/api/forecast", forecastRoutes);
app.use("/api/localities", localityRoutes);
app.use("/api/builders", builderRoutes);
app.use("/api/infrastructure", infrastructureRoutes);
app.use("/api/reports", reportRoutes);
app.use("/api/admin/reports", reportRoutes);
app.use("/api/analytics", analyticsRoutes);
app.use("/api/admin/dashboard", dashboardRoutes);

app.use((_req, res) => res.status(404).json({ success: false, message: "Route not found", data: {}, meta: {} }));
app.use(errorHandler);

export async function seedInitialLocalities() {
  const names = ["Kokapet", "Financial District", "Narsingi", "Tellapur", "Kondapur", "Gachibowli", "Hitec City", "Kompally"];
  await Promise.all(names.map(name => Locality.updateOne(
    { slug: name.toLowerCase().replace(/\s+/g, "-"), name },
    { $setOnInsert: { name, slug: name.toLowerCase().replace(/\s+/g, "-"), city: "Hyderabad", state: "Telangana", isActive: true } },
    { upsert: true }
  )));
}
