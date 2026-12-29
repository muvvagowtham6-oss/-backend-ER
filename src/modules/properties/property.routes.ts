import { Router } from "express";
import { z } from "zod";
import multer from "multer";
import { v2 as cloudinary } from "cloudinary";
import { Property } from "./property.model";
import { authenticate } from "../../middleware/authenticate";
import { authorize } from "../../middleware/authorize";
import { validate } from "../../middleware/validate";
import { AppError } from "../../utils/errors";

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

const propertyBody = z.object({
  title: z.string().min(3).max(200),
  slug: z.string().min(3).max(200).regex(/^[a-z0-9-]+$/),
  description: z.string().min(20),
  builder: z.string().optional(),
  projectName: z.string().optional(),
  propertyType: z.enum(["apartment", "villa", "plot", "commercial"]),
  bhk: z.number().int().positive().optional(),
  price: z.number().nonnegative().optional(),
  pricePerSqft: z.number().nonnegative().optional(),
  areaMin: z.number().positive().optional(),
  areaMax: z.number().positive().optional(),
  locality: z.string(),
  city: z.string().default("Hyderabad"),
  state: z.string().default("Telangana"),
  latitude: z.number().optional(),
  longitude: z.number().optional(),
  amenities: z.array(z.string()).default([]),
  floorPlans: z.array(z.object({ url: z.string().url(), publicId: z.string().optional() })).default([]),
  videoUrl: z.string().url().optional(),
  possessionDate: z.coerce.date().optional(),
  reraNumber: z.string().optional(),
  reraStatus: z.enum(["VERIFIED", "PENDING", "NOT_APPLICABLE"]).default("PENDING"),
  status: z.enum(["AVAILABLE", "SOLD", "UNDER_CONSTRUCTION"]).default("AVAILABLE"),
  featured: z.boolean().default(false)
});

router.get("/", async (req, res, next) => {
  try {
    const page = Math.max(1, Number(req.query.page ?? 1));
    const limit = Math.min(100, Math.max(1, Number(req.query.limit ?? 20)));
    const filter: Record<string, unknown> = {};
    if (req.query.status) filter.status = req.query.status;
    if (req.query.propertyType) filter.propertyType = req.query.propertyType;
    if (req.query.bhk) filter.bhk = Number(req.query.bhk);
    if (req.query.locality) filter.locality = req.query.locality;
    if (req.query.builder) filter.builder = req.query.builder;
    if (req.query.minPrice || req.query.maxPrice) filter.price = {
      ...(req.query.minPrice ? { $gte: Number(req.query.minPrice) } : {}),
      ...(req.query.maxPrice ? { $lte: Number(req.query.maxPrice) } : {})
    };
    if (req.query.search) filter.$text = { $search: String(req.query.search) };
    const sort: Record<string, 1 | -1> = req.query.sort === "price"
      ? { price: req.query.order === "desc" ? -1 : 1 }
      : { createdAt: -1 };
    const [items, total] = await Promise.all([
      Property.find(filter).populate("locality", "name slug").populate("builder", "name").sort(sort).skip((page - 1) * limit).limit(limit),
      Property.countDocuments(filter)
    ]);
    res.json({ success: true, message: "Properties retrieved", data: items, meta: { page, limit, total, pages: Math.ceil(total / limit) } });
  } catch (error) { next(error); }
});

router.get("/featured", async (_req, res, next) => {
  try {
    const items = await Property.find({ featured: true, status: "AVAILABLE" }).populate("locality", "name slug").limit(20);
    res.json({ success: true, message: "Featured properties", data: items, meta: {} });
  } catch (error) { next(error); }
});
router.get("/search", async (req, res, next) => {
  try {
    const items = await Property.find(req.query.q ? { $text: { $search: String(req.query.q) } } : {}).populate("locality", "name slug").limit(50);
    res.json({ success: true, message: "Search complete", data: items, meta: {} });
  } catch (error) { next(error); }
});
router.get("/locality/:localityId", async (req, res, next) => {
  try {
    const items = await Property.find({ locality: req.params.localityId }).populate("builder", "name");
    res.json({ success: true, message: "Locality properties", data: items, meta: {} });
  } catch (error) { next(error); }
});
router.get("/similar/:propertyId", async (req, res, next) => {
  try {
    const source = await Property.findById(req.params.propertyId);
    if (!source) throw new AppError(404, "Property not found", "NOT_FOUND");
    const items = await Property.find({ _id: { $ne: source._id }, locality: source.locality, propertyType: source.propertyType, status: "AVAILABLE" }).limit(10);
    res.json({ success: true, message: "Similar properties", data: items, meta: {} });
  } catch (error) { next(error); }
});
router.get("/slug/:slug", async (req, res, next) => {
  try {
    const item = await Property.findOne({ slug: req.params.slug }).populate("locality").populate("builder");
    if (!item) throw new AppError(404, "Property not found", "NOT_FOUND");
    res.json({ success: true, message: "Property retrieved", data: item, meta: {} });
  } catch (error) { next(error); }
});
router.get("/:id", async (req, res, next) => {
  try {
    const item = await Property.findById(req.params.id).populate("locality").populate("builder");
    if (!item) throw new AppError(404, "Property not found", "NOT_FOUND");
    res.json({ success: true, message: "Property retrieved", data: item, meta: {} });
  } catch (error) { next(error); }
});

router.post("/", authenticate, authorize("ADMIN", "EDITOR"), validate(z.object({ body: propertyBody })), async (req, res, next) => {
  try {
    const item = await Property.create(req.body);
    res.status(201).json({ success: true, message: "Property created", data: item, meta: {} });
  } catch (error: any) {
    if (error?.code === 11000) return next(new AppError(409, "Property slug already exists", "DUPLICATE_SLUG"));
    next(error);
  }
});
router.put("/:id", authenticate, authorize("ADMIN", "EDITOR"), validate(z.object({ body: propertyBody })), async (req, res, next) => {
  try {
    const item = await Property.findByIdAndUpdate(req.params.id, req.body, { new: true, runValidators: true });
    if (!item) throw new AppError(404, "Property not found", "NOT_FOUND");
    res.json({ success: true, message: "Property updated", data: item, meta: {} });
  } catch (error) { next(error); }
});
router.patch("/:id", authenticate, authorize("ADMIN", "EDITOR"), async (req, res, next) => {
  try {
    const item = await Property.findByIdAndUpdate(req.params.id, req.body, { new: true, runValidators: true });
    if (!item) throw new AppError(404, "Property not found", "NOT_FOUND");
    res.json({ success: true, message: "Property updated", data: item, meta: {} });
  } catch (error) { next(error); }
});
router.delete("/:id", authenticate, authorize("ADMIN", "EDITOR"), async (req, res, next) => {
  try {
    const item = await Property.findByIdAndDelete(req.params.id);
    if (!item) throw new AppError(404, "Property not found", "NOT_FOUND");
    res.json({ success: true, message: "Property deleted", data: {}, meta: {} });
  } catch (error) { next(error); }
});

router.post("/:id/images", authenticate, authorize("ADMIN", "EDITOR"), upload.array("images", 10), async (req, res, next) => {
  try {
    if (!process.env.CLOUDINARY_CLOUD_NAME) throw new AppError(503, "Cloudinary is not configured", "INTEGRATION_DISABLED");
    cloudinary.config({ cloud_name: process.env.CLOUDINARY_CLOUD_NAME, api_key: process.env.CLOUDINARY_API_KEY, api_secret: process.env.CLOUDINARY_API_SECRET });
    const property = await Property.findById(req.params.id);
    if (!property) throw new AppError(404, "Property not found", "NOT_FOUND");
    const files = req.files as Express.Multer.File[];
    if (!files?.length) throw new AppError(400, "At least one image is required", "VALIDATION_ERROR");
    const uploads = await Promise.all(files.map(file => new Promise<any>((resolve, reject) => {
      cloudinary.uploader.upload_stream({ folder: "elevate-realty/properties", resource_type: "image", format: "webp" }, (error, result) => error ? reject(error) : resolve(result)).end(file.buffer);
    })));
    property.images.push(...uploads.map(result => ({ url: result.secure_url, publicId: result.public_id, alt: property.title })));
    await property.save();
    res.status(201).json({ success: true, message: "Images uploaded", data: property.images, meta: {} });
  } catch (error) { next(error); }
});
router.delete("/:id/images/:imageId", authenticate, authorize("ADMIN", "EDITOR"), async (req, res, next) => {
  try {
    const property = await Property.findById(req.params.id);
    if (!property) throw new AppError(404, "Property not found", "NOT_FOUND");
    const image = (property.images as any[]).find(item => String(item.publicId) === req.params.imageId);
    if (!image) throw new AppError(404, "Image not found", "NOT_FOUND");
    if (process.env.CLOUDINARY_CLOUD_NAME) await cloudinary.uploader.destroy(String(image.publicId));
    property.images = (property.images as any[]).filter(item => String(item.publicId) !== req.params.imageId) as any;
    await property.save();
    res.json({ success: true, message: "Image deleted", data: {}, meta: {} });
  } catch (error) { next(error); }
});

export default router;
