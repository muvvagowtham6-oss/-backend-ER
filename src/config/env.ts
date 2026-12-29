import dotenv from "dotenv";
dotenv.config();

const nodeEnv = process.env.NODE_ENV ?? "development";

export const env = {
  nodeEnv,
  port: Number(process.env.PORT ?? 5000),
  databaseUrl: process.env.MONGODB_URI?.trim()
    || process.env.DATABASE_URL?.trim()
    || (nodeEnv === "production" ? undefined : "mongodb://127.0.0.1:27017/elevate_realty"),
  accessSecret: process.env.JWT_ACCESS_SECRET ?? "development-access-secret-change-me",
  refreshSecret: process.env.JWT_REFRESH_SECRET ?? "development-refresh-secret-change-me",
  frontendUrl: process.env.FRONTEND_URL ?? "http://localhost:3000"
};
