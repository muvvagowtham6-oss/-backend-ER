import { Router } from "express";
import { z } from "zod";
import { Locality } from "../localities/locality.model";
import { calculateForecast } from "./forecast.service";
import { Forecast, ForecastAudit } from "./forecast.model";
import { authenticate } from "../../middleware/authenticate";
import { authorize } from "../../middleware/authorize";
import { AppError } from "../../utils/errors";

const router = Router();

router.get("/", async (req, res, next) => {
  try {
    const locality = await Locality.findOne({ slug: String(req.query.locality ?? "").toLowerCase() });
    if (!locality) throw new AppError(404, "Locality not found", "NOT_FOUND");
    const amount = Number(req.query.amount);
    const years = Number(req.query.years ?? 5);
    const propertyType = String(req.query.type ?? "apartment");
    if (!Number.isFinite(amount) || amount <= 0 || amount > 100_000_000_000) throw new AppError(400, "Amount must be a positive reasonable value", "VALIDATION_ERROR");
    if (![3, 5, 7, 10, 15, 20].includes(years)) throw new AppError(400, "Years must be 3, 5, 7, 10, 15 or 20", "VALIDATION_ERROR");
    const result = await calculateForecast(String(locality._id), amount, propertyType, years);
    if (result.insufficient) return res.status(422).json({ success: false, message: "Insufficient verified data for a forecast", data: result, meta: {} });
    await ForecastAudit.create({ locality: locality._id, inputAmount: amount, propertyType, selectedHorizon: years, completeForecastResult: result.data, modelVersion: "1.0.0" });
    res.json({ success: true, message: "Forecast calculated", data: result.data, meta: {} });
  } catch (error) { next(error); }
});

router.get("/localities", async (_req, res, next) => {
  try {
    const items = await Locality.find({ isActive: true }).sort({ name: 1 }).select("name slug city state currentPricePerSqft confidenceLevel");
    res.json({ success: true, message: "Forecast localities", data: items, meta: {} });
  } catch (error) { next(error); }
});
router.get("/history/:localityId", async (req, res, next) => {
  try {
    const history = await Forecast.find({ localityId: req.params.localityId }).sort({ generatedAt: -1 }).limit(50);
    res.json({ success: true, message: "Forecast history", data: history, meta: {} });
  } catch (error) { next(error); }
});
router.post("/calculate", async (req, res, next) => {
  try {
    const input = z.object({ localityId: z.string(), amount: z.number().positive().max(100_000_000_000), propertyType: z.string().min(2), years: z.number().int().min(1).max(20) }).parse(req.body);
    const result = await calculateForecast(input.localityId, input.amount, input.propertyType, input.years);
    if (result.insufficient) return res.status(422).json({ success: false, message: "Insufficient verified data", data: result, meta: {} });
    res.json({ success: true, message: "Forecast calculated", data: result.data, meta: {} });
  } catch (error) { next(error); }
});

router.get("/:localityId", async (req, res, next) => {
  try {
    const item = await Forecast.findOne({ localityId: req.params.localityId }).sort({ generatedAt: -1 });
    res.json({ success: true, message: "Latest forecast", data: item, meta: {} });
  } catch (error) { next(error); }
});
router.post("/admin/forecast/recalculate", authenticate, authorize("ADMIN"), async (_req, res) => {
  res.json({ success: true, message: "Forecast recalculation is queued", data: { queued: true }, meta: {} });
});

export default router;
