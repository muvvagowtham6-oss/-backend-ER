import { Router } from "express";
import { randomUUID } from "crypto";

const router = Router();
router.post("/track", async (req, res) => {
  const allowed = ["Lead created", "Property enquiry", "Contact submission", "Forecast generated", "Forecast PDF downloaded", "Advisor contact request", "Property viewed"];
  const eventName = String(req.body.eventName ?? "");
  if (!allowed.includes(eventName)) return res.status(400).json({ success: false, message: "Unknown analytics event", data: {}, meta: {} });
  res.json({ success: true, message: "Event accepted", data: { eventName, eventId: req.body.eventId ?? randomUUID() }, meta: {} });
});
export default router;
