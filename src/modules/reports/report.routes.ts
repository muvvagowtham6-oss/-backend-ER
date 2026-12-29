import { Router } from "express";
import { Readable } from "stream";
import PDFDocument from "pdfkit";
import { z } from "zod";
import { Report } from "./report.model";
import { authenticate } from "../../middleware/authenticate";
import { authorize } from "../../middleware/authorize";

const router = Router();

router.post("/generate", authenticate, authorize("ADMIN", "ADVISOR"), async (req, res, next) => {
  try {
    const input = z.object({
      customer: z.object({ fullName: z.string(), email: z.string().email().optional(), phone: z.string().optional() }).optional(),
      propertyId: z.string().optional(),
      localityId: z.string().optional(),
      leadId: z.string().optional(),
      forecastSnapshot: z.record(z.unknown()).optional(),
      loanAssumptions: z.record(z.unknown()).optional()
    }).parse(req.body);
    const report = await Report.create({ ...input, advisorId: req.user!.id });
    res.status(201).json({ success: true, message: "Report created", data: report, meta: {} });
  } catch (error) { next(error); }
});
router.get("/", authenticate, authorize("ADMIN"), async (_req, res, next) => {
  try {
    res.json({ success: true, message: "Reports", data: await Report.find().sort({ createdAt: -1 }).populate("leadId propertyId localityId advisorId"), meta: {} });
  } catch (error) { next(error); }
});
router.get("/:id", authenticate, async (req, res, next) => {
  try {
    const item = await Report.findById(req.params.id);
    if (!item) return res.status(404).json({ success: false, message: "Report not found", data: {}, meta: {} });
    res.json({ success: true, message: "Report", data: item, meta: {} });
  } catch (error) { next(error); }
});
router.get("/:id/download", authenticate, async (req, res, next) => {
  try {
    const report = await Report.findById(req.params.id);
    if (!report) return res.status(404).json({ success: false, message: "Report not found", data: {}, meta: {} });
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="elevate-report-${report._id}.pdf"`);
    const doc = new PDFDocument({ margin: 50 });
    doc.pipe(res);
    doc.fontSize(20).text("Elevate Realty", { align: "center" });
    doc.moveDown().fontSize(12).text("Forecast and Investment Report");
    doc.moveDown().text(`Report ID: ${report._id}`);
    doc.moveDown().text(`Customer: ${report.customer?.fullName ?? "Not provided"}`);
    doc.moveDown().text(JSON.stringify(report.forecastSnapshot ?? {}, null, 2));
    doc.moveDown().fontSize(9).text("This report is indicative. Past performance does not guarantee future returns.");
    doc.end();
  } catch (error) { next(error); }
});
export default router;
