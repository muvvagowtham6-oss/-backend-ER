import { Router } from "express";
import { z } from "zod";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { User } from "./user.model";
import { env } from "../../config/env";
import { validate } from "../../middleware/validate";
import { authenticate } from "../../middleware/authenticate";
import { AppError } from "../../utils/errors";

const router = Router();
const credentials = z.object({
  body: z.object({ email: z.string().email(), password: z.string().min(8).max(128) })
});

function accessToken(user: any) {
  return jwt.sign({ sub: String(user._id), role: user.role }, env.accessSecret, { expiresIn: "15m" });
}
function refreshToken(user: any) {
  return jwt.sign({ sub: String(user._id), role: user.role }, env.refreshSecret, { expiresIn: "7d" });
}
function setCookies(res: any, access: string, refresh: string) {
  res.cookie("accessToken", access, { httpOnly: true, secure: env.nodeEnv === "production", sameSite: "lax", maxAge: 15 * 60 * 1000 });
  res.cookie("refreshToken", refresh, { httpOnly: true, secure: env.nodeEnv === "production", sameSite: "lax", maxAge: 7 * 24 * 60 * 60 * 1000 });
}

router.post("/register", validate(z.object({ body: z.object({
  fullName: z.string().min(2).max(100), email: z.string().email(), phone: z.string().optional(),
  password: z.string().min(8).max(128), role: z.enum(["ADMIN", "ADVISOR", "EDITOR"]).optional()
}) })), async (req, res, next) => {
  try {
    if (await User.findOne({ email: req.body.email.toLowerCase() })) throw new AppError(409, "Email already registered", "DUPLICATE_EMAIL");
    const user = await User.create({
      fullName: req.body.fullName, email: req.body.email.toLowerCase(), phone: req.body.phone,
      passwordHash: await bcrypt.hash(req.body.password, 12),
      role: req.body.role ?? "ADVISOR"
    });
    res.status(201).json({ success: true, message: "Account created", data: { id: user._id, email: user.email, role: user.role } });
  } catch (error) { next(error); }
});

router.post("/login", validate(credentials), async (req, res, next) => {
  try {
    const user = await User.findOne({ email: req.body.email.toLowerCase() }).select("+passwordHash");
    if (!user || !user.isActive || !await bcrypt.compare(req.body.password, user.passwordHash as string)) {
      throw new AppError(401, "Invalid email or password", "INVALID_CREDENTIALS");
    }
    user.lastLogin = new Date();
    await user.save();
    const access = accessToken(user), refresh = refreshToken(user);
    setCookies(res, access, refresh);
    res.json({ success: true, message: "Login successful", data: { accessToken: access, refreshToken: refresh, user: { id: user._id, fullName: user.fullName, email: user.email, role: user.role } } });
  } catch (error) { next(error); }
});

router.post("/logout", (_req, res) => {
  res.clearCookie("accessToken").clearCookie("refreshToken").json({ success: true, message: "Logged out", data: {} });
});

router.post("/refresh-token", async (req, res, next) => {
  try {
    const token = req.cookies?.refreshToken ?? req.body.refreshToken;
    if (!token) throw new AppError(401, "Refresh token required", "REFRESH_REQUIRED");
    const payload = jwt.verify(token, env.refreshSecret) as { sub: string; role: any };
    const user = await User.findById(payload.sub);
    if (!user || !user.isActive) throw new AppError(401, "Invalid refresh token", "INVALID_REFRESH");
    const access = accessToken(user), refresh = refreshToken(user);
    setCookies(res, access, refresh);
    res.json({ success: true, message: "Token refreshed", data: { accessToken: access, refreshToken: refresh } });
  } catch (error) { next(error); }
});

router.get("/me", authenticate, async (req, res, next) => {
  try {
    const user = await User.findById(req.user!.id);
    if (!user) throw new AppError(404, "User not found", "NOT_FOUND");
    res.json({ success: true, message: "Authenticated user", data: user });
  } catch (error) { next(error); }
});

router.post("/forgot-password", validate(z.object({ body: z.object({ email: z.string().email() }) })), async (req, res) => {
  const user = await User.findOne({ email: req.body.email.toLowerCase() });
  if (user) {
    const reset = jwt.sign({ sub: String(user._id), purpose: "password-reset" }, env.refreshSecret, { expiresIn: "30m" });
    if (env.nodeEnv !== "production") {
      return res.json({ success: true, message: "If the account exists, reset instructions were sent", data: { resetToken: reset }, meta: {} });
    }
  }
  res.json({ success: true, message: "If the account exists, reset instructions were sent", data: {}, meta: {} });
});

router.post("/reset-password", validate(z.object({ body: z.object({ token: z.string(), password: z.string().min(8).max(128) }) })), async (req, res, next) => {
  try {
    const payload = jwt.verify(req.body.token, env.refreshSecret) as { sub: string; purpose?: string };
    if (payload.purpose !== "password-reset") throw new AppError(400, "Invalid reset token", "INVALID_TOKEN");
    const user = await User.findById(payload.sub);
    if (!user) throw new AppError(404, "User not found", "NOT_FOUND");
    user.passwordHash = await bcrypt.hash(req.body.password, 12) as any;
    await user.save();
    res.json({ success: true, message: "Password reset successful", data: {}, meta: {} });
  } catch (error) { next(error); }
});

router.patch("/change-password", authenticate, validate(z.object({ body: z.object({ currentPassword: z.string(), newPassword: z.string().min(8).max(128) }) })), async (req, res, next) => {
  try {
    const user = await User.findById(req.user!.id).select("+passwordHash");
    if (!user || !await bcrypt.compare(req.body.currentPassword, user.passwordHash as string)) {
      throw new AppError(400, "Current password is incorrect", "INVALID_PASSWORD");
    }
    user.passwordHash = await bcrypt.hash(req.body.newPassword, 12) as any;
    await user.save();
    res.json({ success: true, message: "Password changed", data: {}, meta: {} });
  } catch (error) { next(error); }
});

export default router;
