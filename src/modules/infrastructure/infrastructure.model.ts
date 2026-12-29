import { Schema, model } from "mongoose";

const infrastructureSchema = new Schema({
  name: { type: String, required: true },
  description: String,
  projectType: { type: String, enum: ["METRO", "ROAD", "IT_PARK", "MALL", "HOSPITAL", "SCHOOL", "AIRPORT", "RAIL"], required: true },
  locality: { type: Schema.Types.ObjectId, ref: "Locality", required: true, index: true },
  latitude: Number,
  longitude: Number,
  distanceFromLocality: { type: Number, min: 0 },
  status: { type: String, enum: ["ANNOUNCED", "APPROVED", "UNDER_CONSTRUCTION", "OPENED"], required: true },
  expectedCompletionDate: Date,
  sourceUrl: String,
  sourceName: String,
  sourceDate: Date,
  verificationStatus: { type: String, enum: ["PENDING", "VERIFIED", "REJECTED"], default: "PENDING", index: true },
  approvedBy: { type: Schema.Types.ObjectId, ref: "User" },
  approvedAt: Date,
  score: { type: Number, min: 0, max: 100 }
}, { timestamps: true });

export const InfrastructureEvent = model("InfrastructureEvent", infrastructureSchema);
