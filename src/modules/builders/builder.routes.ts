import { Router } from "express";
import { Builder } from "./builder.model";
import { authenticate } from "../../middleware/authenticate";
import { authorize } from "../../middleware/authorize";
import { AppError } from "../../utils/errors";

const router = Router();
router.get("/", async (_req, res, next) => {
  try { res.json({ success: true, message: "Builders", data: await Builder.find().sort({ name: 1 }), meta: {} }); }
  catch (error) { next(error); }
});
router.post("/", authenticate, authorize("ADMIN", "EDITOR"), async (req, res, next) => {
  try { res.status(201).json({ success: true, message: "Builder created", data: await Builder.create(req.body), meta: {} }); }
  catch (error) { next(error); }
});
router.get("/:id", async (req, res, next) => {
  try {
    const item = await Builder.findById(req.params.id);
    if (!item) throw new AppError(404, "Builder not found", "NOT_FOUND");
    res.json({ success: true, message: "Builder", data: item, meta: {} });
  } catch (error) { next(error); }
});
export default router;
