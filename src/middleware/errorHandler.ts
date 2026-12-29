import { Request, Response, NextFunction } from "express";
import { AppError } from "../utils/errors";
import { env } from "../config/env";
import { logger } from "../utils/logger";
import { safeErrorMessage } from "../utils/safe-error-message";

export function errorHandler(error: unknown, _req: Request, res: Response, _next: NextFunction) {
  const appError = error instanceof AppError ? error : new AppError(500, "Internal server error", "INTERNAL_ERROR");
  if (!(error instanceof AppError)) logger.error("Unhandled error", { error: safeErrorMessage(error) });
  res.status(appError.statusCode).json({
    success: false,
    message: appError.message,
    code: appError.code,
    data: env.nodeEnv === "production" ? undefined : appError.details,
  });
}
