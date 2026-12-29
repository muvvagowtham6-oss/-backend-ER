import { Router } from "express";
import { Property } from "../properties/property.model";
import { Lead } from "../leads/lead.model";
import { Forecast } from "../forecasts/forecast.model";
import { authenticate } from "../../middleware/authenticate";
import { authorize } from "../../middleware/authorize";

const router = Router();
router.use(authenticate, authorize("ADMIN"));

router.get("/overview", async (_req, res, next) => {
  try {
    const [totalProperties, activeListings, totalLeads, newLeads, contacted, siteVisits, closed] = await Promise.all([
      Property.countDocuments(), Property.countDocuments({ status: "AVAILABLE" }), Lead.countDocuments(),
      Lead.countDocuments({ status: "NEW" }), Lead.countDocuments({ status: "CONTACTED" }),
      Lead.countDocuments({ status: "SITE_VISIT" }), Lead.countDocuments({ status: "CLOSED" })
    ]);
    res.json({ success: true, message: "Dashboard overview", data: {
      totalProperties, activeListings, totalLeads, newLeads, contacted, siteVisits, closed,
      conversionRate: totalLeads ? Number(((closed / totalLeads) * 100).toFixed(2)) : 0
    }, meta: {} });
  } catch (error) { next(error); }
});
router.get("/leads", async (_req, res, next) => {
  try {
    const [byStatus, bySource, byLocality] = await Promise.all([
      Lead.aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]),
      Lead.aggregate([{ $group: { _id: "$source", count: { $sum: 1 } } }]),
      Lead.aggregate([{ $match: { localityId: { $ne: null } } }, { $group: { _id: "$localityId", count: { $sum: 1 } } }])
    ]);
    res.json({ success: true, message: "Lead dashboard", data: { byStatus, bySource, byLocality }, meta: {} });
  } catch (error) { next(error); }
});
router.get("/properties", async (_req, res, next) => {
  try {
    const popular = await Property.find({ status: "AVAILABLE" }).sort({ featured: -1, createdAt: -1 }).limit(10);
    res.json({ success: true, message: "Property dashboard", data: { popular }, meta: {} });
  } catch (error) { next(error); }
});
router.get("/forecasts", async (_req, res, next) => {
  try {
    res.json({ success: true, message: "Forecast dashboard", data: { total: await Forecast.countDocuments() }, meta: {} });
  } catch (error) { next(error); }
});
router.get("/revenue", async (_req, res, next) => {
  try {
    res.json({ success: true, message: "Revenue dashboard", data: { closedLeads: await Lead.countDocuments({ status: "CLOSED" }) }, meta: {} });
  } catch (error) { next(error); }
});
export default router;
