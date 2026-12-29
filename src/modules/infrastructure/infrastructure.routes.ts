import { Router } from "express";
import { z } from "zod";
import { InfrastructureEvent } from "./infrastructure.model";
import { authenticate } from "../../middleware/authenticate";
import { authorize } from "../../middleware/authorize";
import { AppError } from "../../utils/errors";

const router = Router();
const eventSchema = z.object({
  name: z.string().min(3),
  description: z.string().optional(),
  projectType: z.enum(["METRO", "ROAD", "IT_PARK", "MALL", "HOSPITAL", "SCHOOL", "AIRPORT", "RAIL"]),
  locality: z.string(),
  latitude: z.number().optional(),
  longitude: z.number().optional(),
  distanceFromLocality: z.number().nonnegative(),
  status: z.enum(["ANNOUNCED", "APPROVED", "UNDER_CONSTRUCTION", "OPENED"]),
  expectedCompletionDate: z.coerce.date().optional(),
  sourceUrl: z.string().url().optional(),
  sourceName: z.string().optional(),
  sourceDate: z.coerce.date().optional()
});

router.get("/", async (_req, res, next) => {
  try {
    const items = await InfrastructureEvent.find({ verificationStatus: "VERIFIED" }).populate("locality", "name slug").sort({ createdAt: -1 });
    res.json({ success: true, message: "Verified infrastructure events", data: items, meta: {} });
  } catch (error) { next(error); }
});
router.get("/:id", async (req, res, next) => {
  try {
    const item = await InfrastructureEvent.findById(req.params.id);
    if (!item) throw new AppError(404, "Infrastructure event not found", "NOT_FOUND");
    res.json({ success: true, message: "Infrastructure event", data: item, meta: {} });
  } catch (error) { next(error); }
});
router.post("/", authenticate, authorize("ADMIN", "ADVISOR"), async (req, res, next) => {
  try {
    const input = eventSchema.parse(req.body);
    const item = await InfrastructureEvent.create({ ...input, verificationStatus: "PENDING" });
    res.status(201).json({ success: true, message: "Infrastructure event submitted for verification", data: item, meta: {} });
  } catch (error) { next(error); }
});
router.patch("/:id/verify", authenticate, authorize("ADMIN"), async (req, res, next) => {
  try {
    const verificationStatus = z.enum(["VERIFIED", "REJECTED"]).parse(req.body.verificationStatus);
    const item = await InfrastructureEvent.findByIdAndUpdate(req.params.id, {
      verificationStatus, approvedBy: req.user!.id, approvedAt: new Date()
    }, { new: true, runValidators: true });
    if (!item) throw new AppError(404, "Infrastructure event not found", "NOT_FOUND");
    res.json({ success: true, message: "Verification status updated", data: item, meta: {} });
  } catch (error) { next(error); }
});
export default router;
