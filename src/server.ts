import mongoose from "mongoose";
import { app, seedInitialLocalities } from "./app";
import { connectDatabase } from "./config/database";
import { env } from "./config/env";
import { logger } from "./utils/logger";
import { safeErrorMessage } from "./utils/safe-error-message";

async function start() {
  await connectDatabase();
  await seedInitialLocalities();
  const server = app.listen(env.port, () => logger.info("Elevate Realty API listening", { port: env.port }));
  let shuttingDown = false;

  async function shutdown(signal: string) {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info("Shutdown initiated", { signal });
    server.close(error => {
      if (error) {
        logger.error("HTTP server failed to close cleanly", { error: safeErrorMessage(error) });
        process.exitCode = 1;
      }
      void mongoose.disconnect().then(() => {
        logger.info("Shutdown complete");
      }).catch(disconnectError => {
        logger.error("Failed to disconnect from MongoDB during shutdown", { error: safeErrorMessage(error) });
        process.exitCode = 1;
      });
    });
  }
  process.once("SIGTERM", () => shutdown("SIGTERM"));
  process.once("SIGINT", () => shutdown("SIGINT"));
}

start().catch(error => {
  logger.error("Failed to start server", { error: safeErrorMessage(error) });
  void mongoose.disconnect().catch(disconnectError => {
    logger.error("Failed to close MongoDB connection after startup failure", {
      error: safeErrorMessage(disconnectError)
    });
  }).finally(() => {
    process.exitCode = 1;
  });
});
