import mongoose from "mongoose";
import { env } from "./env";
import { logger } from "../utils/logger";
import { safeErrorMessage } from "../utils/safe-error-message";

let connectionPromise: Promise<typeof mongoose> | undefined;

mongoose.connection.on("connected", () => logger.info("MongoDB connected"));
mongoose.connection.on("disconnected", () => logger.warn("MongoDB disconnected"));
mongoose.connection.on("error", error => {
  logger.error("MongoDB connection error", { error: safeErrorMessage(error) });
});

export async function connectDatabase(): Promise<void> {
  if (mongoose.connection.readyState === 1) return;
  if (!env.databaseUrl) {
    throw new Error("MONGODB_URI is required when NODE_ENV is production");
  }

  if (!connectionPromise) {
    connectionPromise = mongoose.connect(env.databaseUrl, {
      // The backend is a traditional Node.js server; keep a moderate, reusable pool.
      maxPoolSize: env.nodeEnv === "production" ? 50 : 10,
      minPoolSize: env.nodeEnv === "production" ? 10 : 0,
      maxIdleTimeMS: 5 * 60 * 1000,
      serverSelectionTimeoutMS: 10000,
      connectTimeoutMS: 10000,
      socketTimeoutMS: 30000
    });
  }

  const pendingConnection = connectionPromise;
  try {
    await pendingConnection;
  } catch (error) {
    if (connectionPromise === pendingConnection) connectionPromise = undefined;
    throw error;
  }
  if (connectionPromise === pendingConnection) connectionPromise = undefined;
}
