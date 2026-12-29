import { Request, Response, NextFunction } from "express";
import { AppError } from "../utils/errors";

export function authorize(...roles: Array<"ADMIN" | "ADVISOR" | "EDITOR">) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return next(new AppError(403, "You do not have permission for this action", "FORBIDDEN"));
    }
    next();
  };
}
