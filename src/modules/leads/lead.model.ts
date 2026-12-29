import { Schema, model } from "mongoose";

const leadSchema = new Schema({
  fullName: { type: String, required: true, trim: true },
  phone: { type: String, required: true, trim: true },
  email: { type: String, trim: true, lowercase: true },
  countryCode: { type: String, default: "+91" },
  leadType: { type: String, enum: ["CONTACT", "PROPERTY_ENQUIRY", "LIST_PROPERTY", "VALUATION", "FORECAST_REPORT"], required: true },
  propertyId: { type: Schema.Types.ObjectId, ref: "Property" },
  localityId: { type: Schema.Types.ObjectId, ref: "Locality" },
  budget: Number,
  message: String,
  source: { type: String, default: "website" },
  pageUrl: String,
  utmSource: String,
  utmMedium: String,
  utmCampaign: String,
  utmTerm: String,
  utmContent: String,
  status: { type: String, enum: ["NEW", "CONTACTED", "SITE_VISIT", "CLOSED", "LOST"], default: "NEW", index: true },
  assignedAdvisor: { type: Schema.Types.ObjectId, ref: "User" },
  notes: [{ text: String, createdBy: { type: Schema.Types.ObjectId, ref: "User" }, createdAt: { type: Date, default: Date.now } }],
  followUpDate: Date
}, { timestamps: true });

leadSchema.index({ createdAt: -1, status: 1 });
export const Lead = model("Lead", leadSchema);
