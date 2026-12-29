import { ZodSchema } from "zod";
import { Request, Response, NextFunction } from "express";
import { AppError } from "../utils/errors";

export function validate(schema: ZodSchema) {
  return (req: Request, _res: Response, next: NextFunction) => {
    const result = schema.safeParse({ body: req.body, query: req.query, params: req.params });
    if (!result.success) {
      return next(new AppError(400, "Validation failed", "VALIDATION_ERROR", result.error.flatten()));
    }
    req.body = result.data.body ?? req.body;
    next();
  };
}
