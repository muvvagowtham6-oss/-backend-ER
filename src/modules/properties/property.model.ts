import { Schema, model } from "mongoose";

const propertySchema = new Schema({
  title: { type: String, required: true, trim: true },
  slug: { type: String, required: true, unique: true, index: true, lowercase: true },
  description: { type: String, required: true },
  builder: { type: Schema.Types.ObjectId, ref: "Builder", index: true },
  projectName: String,
  propertyType: { type: String, enum: ["apartment", "villa", "plot", "commercial"], required: true },
  bhk: Number,
  price: { type: Number, min: 0 },
  pricePerSqft: { type: Number, min: 0 },
  areaMin: Number,
  areaMax: Number,
  locality: { type: Schema.Types.ObjectId, ref: "Locality", required: true, index: true },
  city: { type: String, default: "Hyderabad" },
  state: { type: String, default: "Telangana" },
  latitude: Number,
  longitude: Number,
  amenities: [{ type: String }],
  images: [{ url: String, publicId: String, alt: String }],
  floorPlans: [{ url: String, publicId: String }],
  videoUrl: String,
  possessionDate: Date,
  reraNumber: String,
  reraStatus: { type: String, enum: ["VERIFIED", "PENDING", "NOT_APPLICABLE"], default: "PENDING" },
  status: { type: String, enum: ["AVAILABLE", "SOLD", "UNDER_CONSTRUCTION"], default: "AVAILABLE", index: true },
  featured: { type: Boolean, default: false, index: true }
}, { timestamps: true });

propertySchema.index({ title: "text", projectName: "text" });
propertySchema.index({ price: 1, bhk: 1, status: 1 });

export const Property = model("Property", propertySchema);
