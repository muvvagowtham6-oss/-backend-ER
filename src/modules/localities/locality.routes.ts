import { Router } from "express";
import { z } from "zod";
import { Locality } from "./locality.model";
import { PriceHistory } from "./price-history.model";
import { authenticate } from "../../middleware/authenticate";
import { authorize } from "../../middleware/authorize";
import { AppError } from "../../utils/errors";

const router = Router();

router.get("/", async (_req, res, next) => {
  try {
    const items = await Locality.find({ isActive: true }).sort({ name: 1 });
    res.json({ success: true, message: "Localities", data: items, meta: {} });
  } catch (error) { next(error); }
});
router.get("/:slug", async (req, res, next) => {
  try {
    const item = await Locality.findOne({ slug: req.params.slug });
    if (!item) throw new AppError(404, "Locality not found", "NOT_FOUND");
    res.json({ success: true, message: "Locality", data: item, meta: {} });
  } catch (error) { next(error); }
});
router.post("/", authenticate, authorize("ADMIN"), async (req, res, next) => {
  try {
    const item = await Locality.create(req.body);
    res.status(201).json({ success: true, message: "Locality created", data: item, meta: {} });
  } catch (error) { next(error); }
});
router.post("/price-history/import", authenticate, authorize("ADMIN"), async (req, res, next) => {
  try {
    const rows = z.array(z.object({
      localityId: z.string(), propertyType: z.string(), year: z.number().int(),
      quarter: z.number().int().min(1).max(4), averagePricePerSqft: z.number().positive(),
      medianPricePerSqft: z.number().positive().optional(), transactionVolume: z.number().nonnegative().optional(),
      source: z.string(), sourceUrl: z.string().url().optional(), verificationStatus: z.enum(["PENDING", "VERIFIED", "REJECTED"]).default("PENDING")
    })).parse(req.body);
    const result = await PriceHistory.insertMany(rows, { ordered: false });
    res.status(201).json({ success: true, message: "Price history imported", data: { inserted: result.length }, meta: {} });
  } catch (error) { next(error); }
});

export default router;
