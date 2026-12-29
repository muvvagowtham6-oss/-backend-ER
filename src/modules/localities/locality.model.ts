import { Schema, model } from "mongoose";

const localitySchema = new Schema({
  name: { type: String, required: true, trim: true },
  slug: { type: String, required: true, unique: true, lowercase: true },
  city: { type: String, default: "Hyderabad" },
  state: { type: String, default: "Telangana" },
  description: String,
  latitude: Number,
  longitude: Number,
  polygon: Schema.Types.Mixed,
  currentPricePerSqft: { type: Number, min: 0 },
  currentRentPerSqft: { type: Number, min: 0 },
  historicalPrices: [Schema.Types.Mixed],
  historicalRent: [Schema.Types.Mixed],
  confidenceLevel: { type: String, enum: ["HIGH", "MEDIUM", "LOW"], default: "LOW" },
  supplyPressure: { type: Number, min: 0, max: 100, default: 0 },
  demandScore: { type: Number, min: 0, max: 100, default: 50 },
  lastForecastUpdated: Date,
  isActive: { type: Boolean, default: true }
}, { timestamps: true });

export const Locality = model("Locality", localitySchema);
