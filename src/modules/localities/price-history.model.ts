import { Schema, model } from "mongoose";

const priceHistorySchema = new Schema({
  localityId: { type: Schema.Types.ObjectId, ref: "Locality", required: true, index: true },
  propertyType: { type: String, required: true },
  year: { type: Number, required: true },
  quarter: { type: Number, min: 1, max: 4, required: true },
  averagePricePerSqft: { type: Number, min: 0, required: true },
  medianPricePerSqft: { type: Number, min: 0 },
  transactionVolume: { type: Number, min: 0 },
  source: { type: String, required: true },
  sourceUrl: String,
  verificationStatus: { type: String, enum: ["PENDING", "VERIFIED", "REJECTED"], default: "PENDING" }
}, { timestamps: true });

priceHistorySchema.index({ localityId: 1, propertyType: 1, year: 1, quarter: 1 }, { unique: true });
export const PriceHistory = model("PriceHistory", priceHistorySchema);
