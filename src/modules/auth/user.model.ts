import { Schema, model, InferSchemaType } from "mongoose";

const userSchema = new Schema({
  fullName: { type: String, required: true, trim: true },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true, index: true },
  phone: { type: String, trim: true },
  passwordHash: { type: String, required: true, select: false },
  role: { type: String, enum: ["ADMIN", "ADVISOR", "EDITOR"], default: "ADVISOR", required: true },
  isActive: { type: Boolean, default: true },
  isEmailVerified: { type: Boolean, default: false },
  twoFactorEnabled: { type: Boolean, default: false },
  lastLogin: Date
}, { timestamps: true });

export type UserDocument = InferSchemaType<typeof userSchema> & { _id: unknown };
export const User = model("User", userSchema);
