import { Schema, model } from "mongoose";

const reportSchema = new Schema({
  customer: { fullName: String, email: String, phone: String },
  propertyId: { type: Schema.Types.ObjectId, ref: "Property" },
  localityId: { type: Schema.Types.ObjectId, ref: "Locality" },
  leadId: { type: Schema.Types.ObjectId, ref: "Lead" },
  advisorId: { type: Schema.Types.ObjectId, ref: "User" },
  forecastSnapshot: Schema.Types.Mixed,
  loanAssumptions: Schema.Types.Mixed,
  pdfUrl: String,
  pdfKey: String
}, { timestamps: true });

export const Report = model("Report", reportSchema);
