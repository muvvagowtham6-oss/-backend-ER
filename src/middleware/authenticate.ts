import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { env } from "../config/env";
import { AppError } from "../utils/errors";

export function authenticate(req: Request, _res: Response, next: NextFunction) {
  const bearer = req.headers.authorization?.startsWith("Bearer ")
    ? req.headers.authorization.slice(7)
    : undefined;
  const token = bearer ?? req.cookies?.accessToken;
  if (!token) return next(new AppError(401, "Authentication required", "UNAUTHENTICATED"));
  try {
    const payload = jwt.verify(token, env.accessSecret) as { sub: string; role: "ADMIN" | "ADVISOR" | "EDITOR" };
    req.user = { id: payload.sub, role: payload.role };
    next();
  } catch {
    next(new AppError(401, "Invalid or expired access token", "INVALID_TOKEN"));
  }
}
