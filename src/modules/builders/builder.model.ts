import { Schema, model } from "mongoose";

const builderSchema = new Schema({
  name: { type: String, required: true, unique: true, trim: true },
  description: String,
  logo: String,
  website: String,
  contactDetails: { phone: String, email: String, address: String },
  projects: [{ type: Schema.Types.ObjectId, ref: "Property" }],
  reraDetails: Schema.Types.Mixed,
  pastProjects: [Schema.Types.Mixed],
  delayHistory: [Schema.Types.Mixed]
}, { timestamps: true });

export const Builder = model("Builder", builderSchema);
