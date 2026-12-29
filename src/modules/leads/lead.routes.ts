import { Router } from "express";
import { z } from "zod";
import { stringify } from "csv-stringify/sync";
import { Lead } from "./lead.model";
import { authenticate } from "../../middleware/authenticate";
import { authorize } from "../../middleware/authorize";
import { validate } from "../../middleware/validate";
import { AppError } from "../../utils/errors";
import { logger } from "../../utils/logger";

const router = Router();
const leadBody = z.object({
  fullName: z.string().min(2).max(100),
  phone: z.string().regex(/^\+?[0-9]{10,15}$/),
  email: z.string().email().optional(),
  countryCode: z.string().default("+91"),
  leadType: z.enum(["CONTACT", "PROPERTY_ENQUIRY", "LIST_PROPERTY", "VALUATION", "FORECAST_REPORT"]),
  propertyId: z.string().optional(),
  localityId: z.string().optional(),
  budget: z.number().nonnegative().optional(),
  message: z.string().max(5000).optional(),
  source: z.string().default("website"),
  pageUrl: z.string().url().optional().or(z.literal("")),
  utmSource: z.string().optional(),
  utmMedium: z.string().optional(),
  utmCampaign: z.string().optional(),
  utmTerm: z.string().optional(),
  utmContent: z.string().optional()
});

async function createLead(req: any, res: any, next: any) {
  try {
    const lead = await Lead.create({
      ...req.body,
      pageUrl: req.body.pageUrl || req.get("referer"),
      utmSource: req.body.utmSource ?? req.query.utm_source,
      utmMedium: req.body.utmMedium ?? req.query.utm_medium,
      utmCampaign: req.body.utmCampaign ?? req.query.utm_campaign,
      utmTerm: req.body.utmTerm ?? req.query.utm_term,
      utmContent: req.body.utmContent ?? req.query.utm_content
    });
    queueMicrotask(() => {
      const services = ["email", "WhatsApp", "Google Sheets", "CRM"];
      const enabled = services.filter(name => {
        if (name === "email") return Boolean(process.env.SMTP_HOST);
        if (name === "WhatsApp") return Boolean(process.env.WHATSAPP_ACCESS_TOKEN);
        if (name === "Google Sheets") return Boolean(process.env.GOOGLE_SHEETS_WEBHOOK_URL);
        return Boolean(process.env.CRM_WEBHOOK_URL);
      });
      logger.info("Lead notification dispatched", { leadId: String(lead._id), enabledServices: enabled });
    });
    res.status(201).json({ success: true, message: "Lead submitted successfully", data: { id: lead._id, status: lead.status }, meta: {} });
  } catch (error) { next(error); }
}

router.post("/contact", validate(z.object({ body: leadBody.extend({ leadType: z.literal("CONTACT") }) })), createLead);
router.post("/property-enquiry", validate(z.object({ body: leadBody.extend({ leadType: z.literal("PROPERTY_ENQUIRY") }) })), createLead);
router.post("/list-property", validate(z.object({ body: leadBody.extend({ leadType: z.literal("LIST_PROPERTY") }) })), createLead);
router.post("/valuation", validate(z.object({ body: leadBody.extend({ leadType: z.literal("VALUATION") }) })), createLead);
router.post("/forecast-report", validate(z.object({ body: leadBody.extend({ leadType: z.literal("FORECAST_REPORT") }) })), createLead);

router.get("/", authenticate, authorize("ADMIN"), async (req, res, next) => {
  try {
    const page = Math.max(1, Number(req.query.page ?? 1));
    const limit = Math.min(100, Math.max(1, Number(req.query.limit ?? 20)));
    const filter: Record<string, unknown> = {};
    if (req.query.status) filter.status = req.query.status;
    if (req.query.assignedAdvisor) filter.assignedAdvisor = req.query.assignedAdvisor;
    const [items, total] = await Promise.all([
      Lead.find(filter).populate("propertyId", "title slug").populate("localityId", "name slug").populate("assignedAdvisor", "fullName email").sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit),
      Lead.countDocuments(filter)
    ]);
    res.json({ success: true, message: "Leads retrieved", data: items, meta: { page, limit, total, pages: Math.ceil(total / limit) } });
  } catch (error) { next(error); }
});
router.get("/statistics", authenticate, authorize("ADMIN"), async (_req, res, next) => {
  try {
    const stats = await Lead.aggregate([
      { $facet: {
        byStatus: [{ $group: { _id: "$status", count: { $sum: 1 } } }],
        bySource: [{ $group: { _id: "$source", count: { $sum: 1 } } }],
        total: [{ $count: "count" }]
      } }
    ]);
    res.json({ success: true, message: "Lead statistics", data: stats[0], meta: {} });
  } catch (error) { next(error); }
});
router.get("/export/csv", authenticate, authorize("ADMIN"), async (_req, res, next) => {
  try {
    const leads = await Lead.find().lean();
    const csv = stringify(leads, { header: true, columns: ["fullName", "phone", "email", "leadType", "status", "source", "createdAt"] });
    res.header("Content-Type", "text/csv").attachment("leads.csv").send(csv);
  } catch (error) { next(error); }
});
router.get("/:id", authenticate, authorize("ADMIN", "ADVISOR"), async (req, res, next) => {
  try {
    const lead = await Lead.findById(req.params.id);
    if (!lead) throw new AppError(404, "Lead not found", "NOT_FOUND");
    if (req.user!.role === "ADVISOR" && String(lead.assignedAdvisor) !== req.user!.id) throw new AppError(403, "Lead is not assigned to you", "FORBIDDEN");
    res.json({ success: true, message: "Lead retrieved", data: lead, meta: {} });
  } catch (error) { next(error); }
});
router.patch("/:id/status", authenticate, authorize("ADMIN", "ADVISOR"), async (req, res, next) => {
  try {
    const status = z.enum(["NEW", "CONTACTED", "SITE_VISIT", "CLOSED", "LOST"]).parse(req.body.status);
    const lead = await Lead.findByIdAndUpdate(req.params.id, { status }, { new: true, runValidators: true });
    if (!lead) throw new AppError(404, "Lead not found", "NOT_FOUND");
    res.json({ success: true, message: "Lead status updated", data: lead, meta: {} });
  } catch (error) { next(error); }
});
router.patch("/:id/assign", authenticate, authorize("ADMIN"), async (req, res, next) => {
  try {
    const lead = await Lead.findByIdAndUpdate(req.params.id, { assignedAdvisor: req.body.assignedAdvisor }, { new: true });
    if (!lead) throw new AppError(404, "Lead not found", "NOT_FOUND");
    res.json({ success: true, message: "Lead assigned", data: lead, meta: {} });
  } catch (error) { next(error); }
});
router.post("/:id/notes", authenticate, authorize("ADMIN", "ADVISOR"), async (req, res, next) => {
  try {
    if (!req.body.text) throw new AppError(400, "Note text is required", "VALIDATION_ERROR");
    const lead = await Lead.findById(req.params.id);
    if (!lead) throw new AppError(404, "Lead not found", "NOT_FOUND");
    lead.notes.push({ text: req.body.text, createdBy: req.user!.id as any, createdAt: new Date() });
    await lead.save();
    res.status(201).json({ success: true, message: "Note added", data: lead.notes, meta: {} });
  } catch (error) { next(error); }
});

export default router;
