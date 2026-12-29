import { Schema, model } from "mongoose";

const forecastSchema = new Schema({
  localityId: { type: Schema.Types.ObjectId, ref: "Locality", required: true, index: true },
  propertyType: { type: String, required: true },
  baseAmount: { type: Number, required: true },
  inputParameters: Schema.Types.Mixed,
  forecastYears: [Number],
  lowValues: [Number],
  likelyValues: [Number],
  highValues: [Number],
  confidenceLevel: { type: String, enum: ["HIGH", "MEDIUM", "LOW"] },
  growthAssumptions: Schema.Types.Mixed,
  infrastructureDrivers: [Schema.Types.Mixed],
  dataSources: [String],
  modelVersion: { type: String, default: "1.0.0" },
  generatedAt: { type: Date, default: Date.now },
  lastUpdatedAt: { type: Date, default: Date.now }
}, { timestamps: true });

export const Forecast = model("Forecast", forecastSchema);

const auditSchema = new Schema({
  leadReference: { type: Schema.Types.ObjectId, ref: "Lead" },
  locality: { type: Schema.Types.ObjectId, ref: "Locality", required: true },
  inputAmount: Number,
  propertyType: String,
  selectedHorizon: Number,
  completeForecastResult: Schema.Types.Mixed,
  modelVersion: String,
  timestamp: { type: Date, default: Date.now }
});
export const ForecastAudit = model("ForecastAudit", auditSchema);
