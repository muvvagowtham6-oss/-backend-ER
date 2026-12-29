import csv
import io
import math
import os
import re
import uuid
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

import bcrypt
import jwt
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, HTTPException, Request, Response, UploadFile, File
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse
from motor.motor_asyncio import AsyncIOMotorClient
from bson import ObjectId
from pymongo import ReturnDocument
from pydantic import BaseModel, EmailStr, Field
from reportlab.pdfgen import canvas

load_dotenv()

NODE_ENV = os.getenv("NODE_ENV", "development")
PORT = int(os.getenv("PORT", "5000"))
MONGODB_URI = os.getenv("MONGODB_URI") or os.getenv("DATABASE_URL")
if not MONGODB_URI and NODE_ENV != "production":
    MONGODB_URI = "mongodb://127.0.0.1:27017/elevate_realty"

ACCESS_SECRET = os.getenv("JWT_ACCESS_SECRET", "")
REFRESH_SECRET = os.getenv("JWT_REFRESH_SECRET", "")
if NODE_ENV != "production":
    ACCESS_SECRET = ACCESS_SECRET or "development-access-secret-change-me"
    REFRESH_SECRET = REFRESH_SECRET or "development-refresh-secret-change-me"
FRONTEND_URL = os.getenv("FRONTEND_URL", "http://localhost:3000")

mongo_client: Optional[AsyncIOMotorClient] = None
db = None


def oid(value: str) -> ObjectId:
    if not ObjectId.is_valid(value):
        raise HTTPException(status_code=400, detail="Invalid ID")
    return ObjectId(value)


def clean(value: Any) -> Any:
    if isinstance(value, ObjectId):
        return str(value)
    if isinstance(value, datetime):
        return value.isoformat()
    if isinstance(value, list):
        return [clean(item) for item in value]
    if isinstance(value, dict):
        return {key: clean(item) for key, item in value.items()}
    return value


def api_success(message: str, data: Any = None, meta: Optional[dict] = None, status_code: int = 200):
    payload = {"success": True, "message": message, "data": clean(data if data is not None else {}), "meta": meta or {}}
    return JSONResponse(content=payload, status_code=status_code) if status_code != 200 else payload


def api_error(status_code: int, message: str, code: str = "ERROR"):
    raise HTTPException(status_code=status_code, detail={"success": False, "message": message, "code": code, "data": {}, "meta": {}})


async def db_collection(name: str):
    if db is None:
        api_error(503, "Database unavailable", "DATABASE_UNAVAILABLE")
    return db[name]


@asynccontextmanager
async def lifespan(app: FastAPI):
    global mongo_client, db
    if NODE_ENV == "production":
        missing = [
            name for name, value in (
                ("MONGODB_URI", MONGODB_URI),
                ("JWT_ACCESS_SECRET", ACCESS_SECRET),
                ("JWT_REFRESH_SECRET", REFRESH_SECRET),
            )
            if not value
        ]
        if missing:
            raise RuntimeError(f"Missing required production environment variables: {', '.join(missing)}")
    if not MONGODB_URI:
        yield
        return
    mongo_client = AsyncIOMotorClient(MONGODB_URI, maxPoolSize=50 if NODE_ENV == "production" else 10)
    db = mongo_client.get_default_database("elevate_realty")
    try:
        await mongo_client.admin.command("ping")
    except Exception:
        pass
    await seed_initial_localities()
    yield
    if mongo_client:
        mongo_client.close()


app = FastAPI(
    title="Elevate Realty API",
    version="1.0.0",
    lifespan=lifespan,
    docs_url="/api/docs",
    redoc_url=None,
    openapi_url="/api/openapi.json",
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[FRONTEND_URL],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    return response


async def seed_initial_localities():
    if db is None:
        return
    for name in ["Kokapet", "Financial District", "Narsingi", "Tellapur", "Kondapur", "Gachibowli", "Hitec City", "Kompally"]:
        slug = re.sub(r"\s+", "-", name.lower())
        await db.localities.update_one(
            {"slug": slug},
            {"$setOnInsert": {"name": name, "slug": slug, "city": "Hyderabad", "state": "Telangana", "isActive": True}},
            upsert=True,
        )


def access_token(user: dict) -> str:
    return jwt.encode({"sub": str(user["_id"]), "role": user["role"], "exp": datetime.now(timezone.utc) + timedelta(minutes=15)}, ACCESS_SECRET, algorithm="HS256")


def refresh_token(user: dict) -> str:
    return jwt.encode({"sub": str(user["_id"]), "role": user["role"], "exp": datetime.now(timezone.utc) + timedelta(days=7)}, REFRESH_SECRET, algorithm="HS256")


def public_user(user: dict) -> dict:
    return {key: value for key, value in user.items() if key != "passwordHash"}


async def get_current_user(request: Request) -> dict:
    bearer = request.headers.get("Authorization")
    token = bearer.removeprefix("Bearer ").strip() if bearer and bearer.startswith("Bearer ") else request.cookies.get("accessToken")
    if not token:
        api_error(401, "Authentication required", "UNAUTHENTICATED")
    try:
        payload = jwt.decode(token, ACCESS_SECRET, algorithms=["HS256"])
    except jwt.PyJWTError:
        api_error(401, "Invalid or expired access token", "INVALID_TOKEN")
    users = await db_collection("users")
    user = await users.find_one({"_id": oid(payload["sub"])})
    if not user or not user.get("isActive", True):
        api_error(401, "Invalid access token", "INVALID_TOKEN")
    user["_id"] = str(user["_id"])
    return public_user(user)


def require_roles(*roles: str):
    async def guard(user: dict = Depends(get_current_user)):
        if user["role"] not in roles:
            api_error(403, "Forbidden", "FORBIDDEN")
        return user
    return guard


class RegisterInput(BaseModel):
    fullName: str = Field(min_length=2, max_length=100)
    email: EmailStr
    phone: Optional[str] = None
    password: str = Field(min_length=8, max_length=128)
    role: Optional[str] = Field(default="ADVISOR", pattern="^(ADMIN|ADVISOR|EDITOR)$")


class LoginInput(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)


@app.get("/api/health")
async def health():
    connected = False
    if mongo_client:
        try:
            await mongo_client.admin.command("ping")
            connected = True
        except Exception:
            pass
    status = 200 if connected else 503
    return Response(
        content=__import__("json").dumps({
            "success": connected,
            "message": "Elevate Realty backend is running",
            "database": {"status": "connected" if connected else "disconnected"},
            "timestamp": datetime.now(timezone.utc).isoformat(),
        }),
        status_code=status,
        media_type="application/json",
    )


@app.post("/api/auth/register")
async def register(body: RegisterInput):
    users = await db_collection("users")
    email = str(body.email).lower()
    if await users.find_one({"email": email}):
        api_error(409, "Email already registered", "DUPLICATE_EMAIL")
    now = datetime.now(timezone.utc)
    user = {
        "fullName": body.fullName,
        "email": email,
        "phone": body.phone,
        "passwordHash": bcrypt.hashpw(body.password.encode(), bcrypt.gensalt(rounds=12)).decode(),
        "role": body.role or "ADVISOR",
        "isActive": True,
        "isEmailVerified": False,
        "twoFactorEnabled": False,
        "createdAt": now,
        "updatedAt": now,
    }
    result = await users.insert_one(user)
    return api_success("Account created", {"id": str(result.inserted_id), "email": email, "role": user["role"]}, status_code=201)


@app.post("/api/auth/login")
async def login(body: LoginInput, response: Response):
    users = await db_collection("users")
    user = await users.find_one({"email": str(body.email).lower()})
    if not user or not user.get("isActive") or not bcrypt.checkpw(body.password.encode(), user["passwordHash"].encode()):
        api_error(401, "Invalid email or password", "INVALID_CREDENTIALS")
    await users.update_one({"_id": user["_id"]}, {"$set": {"lastLogin": datetime.now(timezone.utc)}})
    access, refresh = access_token(user), refresh_token(user)
    secure = NODE_ENV == "production"
    response.set_cookie("accessToken", access, httponly=True, secure=secure, samesite="lax", max_age=900)
    response.set_cookie("refreshToken", refresh, httponly=True, secure=secure, samesite="lax", max_age=604800)
    return api_success("Login successful", {"accessToken": access, "refreshToken": refresh, "user": {
        "id": str(user["_id"]), "fullName": user["fullName"], "email": user["email"], "role": user["role"]
    }})


@app.post("/api/auth/logout")
async def logout(response: Response):
    response.delete_cookie("accessToken")
    response.delete_cookie("refreshToken")
    return api_success("Logged out")


class RefreshInput(BaseModel):
    refreshToken: Optional[str] = None


@app.post("/api/auth/refresh-token")
async def refresh(body: RefreshInput, request: Request, response: Response):
    token = request.cookies.get("refreshToken") or body.refreshToken
    if not token:
        api_error(401, "Refresh token required", "REFRESH_REQUIRED")
    try:
        payload = jwt.decode(token, REFRESH_SECRET, algorithms=["HS256"])
    except jwt.PyJWTError:
        api_error(401, "Invalid refresh token", "INVALID_REFRESH")
    users = await db_collection("users")
    user = await users.find_one({"_id": oid(payload["sub"])})
    if not user or not user.get("isActive"):
        api_error(401, "Invalid refresh token", "INVALID_REFRESH")
    access, refresh_value = access_token(user), refresh_token(user)
    secure = NODE_ENV == "production"
    response.set_cookie("accessToken", access, httponly=True, secure=secure, samesite="lax", max_age=900)
    response.set_cookie("refreshToken", refresh_value, httponly=True, secure=secure, samesite="lax", max_age=604800)
    return api_success("Token refreshed", {"accessToken": access, "refreshToken": refresh_value})


@app.get("/api/auth/me")
async def me(user: dict = Depends(get_current_user)):
    return api_success("Authenticated user", clean(user))


class ForgotInput(BaseModel):
    email: EmailStr


@app.post("/api/auth/forgot-password")
async def forgot(body: ForgotInput):
    users = await db_collection("users")
    user = await users.find_one({"email": str(body.email).lower()})
    data = {}
    if user and NODE_ENV != "production":
        data["resetToken"] = jwt.encode(
            {"sub": str(user["_id"]), "purpose": "password-reset", "exp": datetime.now(timezone.utc) + timedelta(minutes=30)},
            REFRESH_SECRET,
            algorithm="HS256",
        )
    return api_success("If the account exists, reset instructions were sent", data)


class ResetInput(BaseModel):
    token: str
    password: str = Field(min_length=8, max_length=128)


@app.post("/api/auth/reset-password")
async def reset(body: ResetInput):
    try:
        payload = jwt.decode(body.token, REFRESH_SECRET, algorithms=["HS256"])
    except jwt.PyJWTError:
        api_error(400, "Invalid reset token", "INVALID_TOKEN")
    if payload.get("purpose") != "password-reset":
        api_error(400, "Invalid reset token", "INVALID_TOKEN")
    users = await db_collection("users")
    user = await users.find_one({"_id": oid(payload["sub"])})
    if not user:
        api_error(404, "User not found", "NOT_FOUND")
    password_hash = bcrypt.hashpw(body.password.encode(), bcrypt.gensalt(rounds=12)).decode()
    await users.update_one({"_id": user["_id"]}, {"$set": {"passwordHash": password_hash}})
    return api_success("Password reset successful")


class ChangePasswordInput(BaseModel):
    currentPassword: str
    newPassword: str = Field(min_length=8, max_length=128)


@app.patch("/api/auth/change-password")
async def change_password(body: ChangePasswordInput, user: dict = Depends(get_current_user)):
    users = await db_collection("users")
    current = await users.find_one({"_id": oid(user["_id"])})
    if not current or not bcrypt.checkpw(body.currentPassword.encode(), current["passwordHash"].encode()):
        api_error(400, "Current password is incorrect", "INVALID_PASSWORD")
    password_hash = bcrypt.hashpw(body.newPassword.encode(), bcrypt.gensalt(rounds=12)).decode()
    await users.update_one({"_id": current["_id"]}, {"$set": {"passwordHash": password_hash}})
    return api_success("Password changed")


async def populate_id(collection_name: str, value: Any, fields: dict) -> Any:
    if not value:
        return value
    collection = await db_collection(collection_name)
    item = await collection.find_one({"_id": oid(str(value))}, fields)
    return clean(item) if item else None


def prepare_document(body: dict) -> dict:
    document = dict(body)
    for key in ("locality", "builder", "propertyId", "localityId", "assignedAdvisor", "leadId", "advisorId"):
        if key in document and document[key]:
            document[key] = oid(str(document[key]))
    now = datetime.now(timezone.utc)
    document["createdAt"] = now
    document["updatedAt"] = now
    return document


@app.get("/api/properties")
async def list_properties(
    page: int = 1,
    limit: int = 20,
    status: Optional[str] = None,
    propertyType: Optional[str] = None,
    bhk: Optional[int] = None,
    locality: Optional[str] = None,
    builder: Optional[str] = None,
    minPrice: Optional[float] = None,
    maxPrice: Optional[float] = None,
    search: Optional[str] = None,
    sort: Optional[str] = None,
    order: Optional[str] = None,
):
    page = max(1, page)
    limit = min(100, max(1, limit))
    query: dict[str, Any] = {}
    if status:
        query["status"] = status
    if propertyType:
        query["propertyType"] = propertyType
    if bhk:
        query["bhk"] = bhk
    if locality:
        query["locality"] = oid(locality)
    if builder:
        query["builder"] = oid(builder)
    if minPrice is not None or maxPrice is not None:
        query["price"] = {}
        if minPrice is not None:
            query["price"]["$gte"] = minPrice
        if maxPrice is not None:
            query["price"]["$lte"] = maxPrice
    if search:
        query["$or"] = [
            {"title": {"$regex": search, "$options": "i"}},
            {"projectName": {"$regex": search, "$options": "i"}},
        ]
    properties = await db_collection("properties")
    sort_query = [("price", -1 if order == "desc" else 1)] if sort == "price" else [("createdAt", -1)]
    items = await properties.find(query).sort(sort_query).skip((page - 1) * limit).limit(limit).to_list(length=limit)
    total = await properties.count_documents(query)
    for item in items:
        item["_id"] = str(item["_id"])
        if item.get("locality"):
            localities = await db_collection("localities")
            locality_doc = await localities.find_one({"_id": item["locality"]}, {"name": 1, "slug": 1})
            item["locality"] = clean(locality_doc) if locality_doc else str(item["locality"])
        if item.get("builder"):
            builders = await db_collection("builders")
            builder_doc = await builders.find_one({"_id": item["builder"]}, {"name": 1})
            item["builder"] = clean(builder_doc) if builder_doc else str(item["builder"])
    return api_success(
        "Properties retrieved",
        items,
        {"page": page, "limit": limit, "total": total, "pages": math.ceil(total / limit)},
    )


@app.get("/api/properties/featured")
async def featured_properties():
    properties = await db_collection("properties")
    items = await properties.find({"featured": True, "status": "AVAILABLE"}).limit(20).to_list(length=20)
    return api_success("Featured properties", items)


@app.get("/api/properties/search")
async def search_properties(q: Optional[str] = None):
    properties = await db_collection("properties")
    query = {"$or": [{"title": {"$regex": q, "$options": "i"}}, {"projectName": {"$regex": q, "$options": "i"}}]} if q else {}
    items = await properties.find(query).limit(50).to_list(length=50)
    return api_success("Search complete", items)


@app.get("/api/properties/locality/{locality_id}")
async def properties_by_locality(locality_id: str):
    properties = await db_collection("properties")
    items = await properties.find({"locality": oid(locality_id)}).to_list(length=1000)
    return api_success("Locality properties", items)


@app.get("/api/properties/similar/{property_id}")
async def similar_properties(property_id: str):
    properties = await db_collection("properties")
    source = await properties.find_one({"_id": oid(property_id)})
    if not source:
        api_error(404, "Property not found", "NOT_FOUND")
    items = await properties.find({
        "_id": {"$ne": source["_id"]},
        "locality": source["locality"],
        "propertyType": source["propertyType"],
        "status": "AVAILABLE",
    }).limit(10).to_list(length=10)
    return api_success("Similar properties", items)


@app.get("/api/properties/slug/{slug}")
async def property_by_slug(slug: str):
    properties = await db_collection("properties")
    item = await properties.find_one({"slug": slug})
    if not item:
        api_error(404, "Property not found", "NOT_FOUND")
    return api_success("Property retrieved", item)


@app.get("/api/properties/{property_id}")
async def property_by_id(property_id: str):
    properties = await db_collection("properties")
    item = await properties.find_one({"_id": oid(property_id)})
    if not item:
        api_error(404, "Property not found", "NOT_FOUND")
    return api_success("Property retrieved", item)


@app.post("/api/properties")
async def create_property(body: dict, user: dict = Depends(require_roles("ADMIN", "EDITOR"))):
    properties = await db_collection("properties")
    if await properties.find_one({"slug": body.get("slug")}):
        api_error(409, "Property slug already exists", "DUPLICATE_SLUG")
    document = prepare_document(body)
    result = await properties.insert_one(document)
    document["_id"] = result.inserted_id
    return api_success("Property created", document, status_code=201)


@app.put("/api/properties/{property_id}")
async def replace_property(property_id: str, body: dict, user: dict = Depends(require_roles("ADMIN", "EDITOR"))):
    properties = await db_collection("properties")
    document = prepare_document(body)
    document["updatedAt"] = datetime.now(timezone.utc)
    result = await properties.find_one_and_replace({"_id": oid(property_id)}, document, return_document=ReturnDocument.AFTER)
    if not result:
        api_error(404, "Property not found", "NOT_FOUND")
    return api_success("Property updated", result)


@app.patch("/api/properties/{property_id}")
async def update_property(property_id: str, body: dict, user: dict = Depends(require_roles("ADMIN", "EDITOR"))):
    properties = await db_collection("properties")
    body = dict(body)
    for key in ("locality", "builder"):
        if key in body and body[key]:
            body[key] = oid(str(body[key]))
    body["updatedAt"] = datetime.now(timezone.utc)
    result = await properties.find_one_and_update({"_id": oid(property_id)}, {"$set": body}, return_document=True)
    if not result:
        api_error(404, "Property not found", "NOT_FOUND")
    return api_success("Property updated", result)


@app.delete("/api/properties/{property_id}")
async def delete_property(property_id: str, user: dict = Depends(require_roles("ADMIN", "EDITOR"))):
    properties = await db_collection("properties")
    result = await properties.delete_one({"_id": oid(property_id)})
    if not result.deleted_count:
        api_error(404, "Property not found", "NOT_FOUND")
    return api_success("Property deleted")


@app.post("/api/properties/{property_id}/images")
async def upload_property_images(
    property_id: str,
    files: list[UploadFile] = File(...),
    user: dict = Depends(require_roles("ADMIN", "EDITOR")),
):
    cloud_name = os.getenv("CLOUDINARY_CLOUD_NAME")
    if not cloud_name:
        api_error(503, "Cloudinary is not configured", "INTEGRATION_DISABLED")
    try:
        import cloudinary
        import cloudinary.uploader
        cloudinary.config(
            cloud_name=cloud_name,
            api_key=os.getenv("CLOUDINARY_API_KEY"),
            api_secret=os.getenv("CLOUDINARY_API_SECRET"),
        )
    except ImportError:
        api_error(503, "Cloudinary package is not available", "INTEGRATION_DISABLED")
    properties = await db_collection("properties")
    property_doc = await properties.find_one({"_id": oid(property_id)})
    if not property_doc:
        api_error(404, "Property not found", "NOT_FOUND")
    uploads = []
    for file in files[:10]:
        content = await file.read()
        if len(content) > 5 * 1024 * 1024:
            api_error(400, "Image exceeds 5 MB", "VALIDATION_ERROR")
        result = cloudinary.uploader.upload(content, folder="elevate-realty/properties", resource_type="image", format="webp")
        uploads.append({"url": result["secure_url"], "publicId": result["public_id"], "alt": property_doc["title"]})
    await properties.update_one({"_id": property_doc["_id"]}, {"$push": {"images": {"$each": uploads}}})
    return api_success("Images uploaded", uploads, status_code=201)


@app.delete("/api/properties/{property_id}/images/{image_id}")
async def delete_property_image(property_id: str, image_id: str, user: dict = Depends(require_roles("ADMIN", "EDITOR"))):
    properties = await db_collection("properties")
    property_doc = await properties.find_one({"_id": oid(property_id)})
    if not property_doc:
        api_error(404, "Property not found", "NOT_FOUND")
    images = property_doc.get("images", [])
    image = next((item for item in images if item.get("publicId") == image_id), None)
    if not image:
        api_error(404, "Image not found", "NOT_FOUND")
    if os.getenv("CLOUDINARY_CLOUD_NAME"):
        import cloudinary
        import cloudinary.uploader
        cloudinary.uploader.destroy(image_id)
    await properties.update_one({"_id": property_doc["_id"]}, {"$pull": {"images": {"publicId": image_id}}})
    return api_success("Image deleted")


class LeadInput(BaseModel):
    fullName: str = Field(min_length=2, max_length=100)
    phone: str
    email: Optional[EmailStr] = None
    countryCode: str = "+91"
    leadType: str
    propertyId: Optional[str] = None
    localityId: Optional[str] = None
    budget: Optional[float] = Field(default=None, ge=0)
    message: Optional[str] = Field(default=None, max_length=5000)
    source: str = "website"
    pageUrl: Optional[str] = None
    utmSource: Optional[str] = None
    utmMedium: Optional[str] = None
    utmCampaign: Optional[str] = None
    utmTerm: Optional[str] = None
    utmContent: Optional[str] = None


async def create_lead(body: LeadInput, request: Request, lead_type: str):
    if not re.match(r"^\+?[0-9]{10,15}$", body.phone):
        api_error(400, "Invalid phone number", "VALIDATION_ERROR")
    if body.leadType != lead_type:
        api_error(400, "Invalid lead type", "VALIDATION_ERROR")
    lead = body.model_dump(exclude_none=True)
    lead["leadType"] = lead_type
    lead["pageUrl"] = lead.get("pageUrl") or request.headers.get("referer")
    lead["utmSource"] = lead.get("utmSource") or request.query_params.get("utm_source")
    lead["utmMedium"] = lead.get("utmMedium") or request.query_params.get("utm_medium")
    lead["utmCampaign"] = lead.get("utmCampaign") or request.query_params.get("utm_campaign")
    lead["utmTerm"] = lead.get("utmTerm") or request.query_params.get("utm_term")
    lead["utmContent"] = lead.get("utmContent") or request.query_params.get("utm_content")
    lead["status"] = "NEW"
    for key in ("propertyId", "localityId"):
        if lead.get(key):
            lead[key] = oid(str(lead[key]))
    leads = await db_collection("leads")
    now = datetime.now(timezone.utc)
    lead.update({"createdAt": now, "updatedAt": now})
    if lead.get("email"):
        lead["email"] = str(lead["email"]).lower()
    result = await leads.insert_one(lead)
    return api_success("Lead submitted successfully", {"id": str(result.inserted_id), "status": "NEW"}, status_code=201)


@app.post("/api/leads/contact")
async def lead_contact(body: LeadInput, request: Request):
    return await create_lead(body, request, "CONTACT")


@app.post("/api/leads/property-enquiry")
async def lead_property(body: LeadInput, request: Request):
    return await create_lead(body, request, "PROPERTY_ENQUIRY")


@app.post("/api/leads/list-property")
async def lead_list(body: LeadInput, request: Request):
    return await create_lead(body, request, "LIST_PROPERTY")


@app.post("/api/leads/valuation")
async def lead_valuation(body: LeadInput, request: Request):
    return await create_lead(body, request, "VALUATION")


@app.post("/api/leads/forecast-report")
async def lead_forecast(body: LeadInput, request: Request):
    return await create_lead(body, request, "FORECAST_REPORT")


async def get_lead_list(page: int, limit: int, status: Optional[str], assignedAdvisor: Optional[str]):
    page = max(1, page)
    limit = min(100, max(1, limit))
    query = {}
    if status:
        query["status"] = status
    if assignedAdvisor:
        query["assignedAdvisor"] = oid(assignedAdvisor)
    leads = await db_collection("leads")
    items = await leads.find(query).sort("createdAt", -1).skip((page - 1) * limit).limit(limit).to_list(length=limit)
    total = await leads.count_documents(query)
    return api_success("Leads retrieved", items, {"page": page, "limit": limit, "total": total, "pages": math.ceil(total / limit)})


@app.get("/api/leads")
@app.get("/api/admin/leads")
async def list_leads(
    page: int = 1,
    limit: int = 20,
    status: Optional[str] = None,
    assignedAdvisor: Optional[str] = None,
    user: dict = Depends(require_roles("ADMIN")),
):
    return await get_lead_list(page, limit, status, assignedAdvisor)


@app.get("/api/leads/statistics")
async def lead_statistics(user: dict = Depends(require_roles("ADMIN"))):
    leads = await db_collection("leads")
    pipeline_status = [{"$group": {"_id": "$status", "count": {"$sum": 1}}}]
    pipeline_source = [{"$group": {"_id": "$source", "count": {"$sum": 1}}}]
    by_status = await leads.aggregate(pipeline_status).to_list(length=100)
    by_source = await leads.aggregate(pipeline_source).to_list(length=100)
    total = await leads.count_documents({})
    return api_success("Lead statistics", {"byStatus": by_status, "bySource": by_source, "total": [{"count": total}]})


@app.get("/api/leads/export/csv")
async def export_leads(user: dict = Depends(require_roles("ADMIN"))):
    leads = await db_collection("leads")
    items = await leads.find().to_list(length=10000)
    output = io.StringIO()
    writer = csv.DictWriter(output, fieldnames=["fullName", "phone", "email", "leadType", "status", "source", "createdAt"])
    writer.writeheader()
    for item in items:
        writer.writerow({key: clean(item.get(key, "")) for key in writer.fieldnames})
    headers = {"Content-Disposition": 'attachment; filename="leads.csv"'}
    return StreamingResponse(io.BytesIO(output.getvalue().encode()), media_type="text/csv", headers=headers)


@app.get("/api/leads/{lead_id}")
async def get_lead(lead_id: str, user: dict = Depends(require_roles("ADMIN", "ADVISOR"))):
    leads = await db_collection("leads")
    lead = await leads.find_one({"_id": oid(lead_id)})
    if not lead:
        api_error(404, "Lead not found", "NOT_FOUND")
    if user["role"] == "ADVISOR" and str(lead.get("assignedAdvisor")) != user["_id"]:
        api_error(403, "Lead is not assigned to you", "FORBIDDEN")
    return api_success("Lead retrieved", lead)


@app.patch("/api/leads/{lead_id}/status")
async def update_lead_status(lead_id: str, body: dict, user: dict = Depends(require_roles("ADMIN", "ADVISOR"))):
    if body.get("status") not in ["NEW", "CONTACTED", "SITE_VISIT", "CLOSED", "LOST"]:
        api_error(400, "Invalid lead status", "VALIDATION_ERROR")
    leads = await db_collection("leads")
    lead = await leads.find_one_and_update(
        {"_id": oid(lead_id)},
        {"$set": {"status": body["status"], "updatedAt": datetime.now(timezone.utc)}},
        return_document=ReturnDocument.AFTER,
    )
    if not lead:
        api_error(404, "Lead not found", "NOT_FOUND")
    return api_success("Lead status updated", lead)


@app.patch("/api/leads/{lead_id}/assign")
async def assign_lead(lead_id: str, body: dict, user: dict = Depends(require_roles("ADMIN"))):
    leads = await db_collection("leads")
    lead = await leads.find_one_and_update(
        {"_id": oid(lead_id)},
        {"$set": {"assignedAdvisor": oid(str(body["assignedAdvisor"])), "updatedAt": datetime.now(timezone.utc)}},
        return_document=ReturnDocument.AFTER,
    )
    if not lead:
        api_error(404, "Lead not found", "NOT_FOUND")
    return api_success("Lead assigned", lead)


@app.post("/api/leads/{lead_id}/notes")
async def add_lead_note(lead_id: str, body: dict, user: dict = Depends(require_roles("ADMIN", "ADVISOR"))):
    if not body.get("text"):
        api_error(400, "Note text is required", "VALIDATION_ERROR")
    leads = await db_collection("leads")
    note = {"text": body["text"], "createdBy": oid(user["_id"]), "createdAt": datetime.now(timezone.utc)}
    lead = await leads.find_one_and_update(
        {"_id": oid(lead_id)},
        {"$push": {"notes": note}},
        return_document=ReturnDocument.AFTER,
    )
    if not lead:
        api_error(404, "Lead not found", "NOT_FOUND")
    return api_success("Note added", lead.get("notes", []), status_code=201)


@app.get("/api/localities")
async def list_localities():
    localities = await db_collection("localities")
    items = await localities.find({"isActive": True}).sort("name", 1).to_list(length=1000)
    return api_success("Localities", items)


@app.get("/api/localities/{slug}")
async def locality_by_slug(slug: str):
    localities = await db_collection("localities")
    item = await localities.find_one({"slug": slug})
    if not item:
        api_error(404, "Locality not found", "NOT_FOUND")
    return api_success("Locality", item)


@app.post("/api/localities")
async def create_locality(body: dict, user: dict = Depends(require_roles("ADMIN"))):
    localities = await db_collection("localities")
    document = prepare_document(body)
    result = await localities.insert_one(document)
    document["_id"] = result.inserted_id
    return api_success("Locality created", document, status_code=201)


@app.post("/api/localities/price-history/import")
async def import_price_history(body: list[dict], user: dict = Depends(require_roles("ADMIN"))):
    allowed_status = {"PENDING", "VERIFIED", "REJECTED"}
    for row in body:
        if not row.get("localityId") or not row.get("source"):
            api_error(400, "Invalid price history row", "VALIDATION_ERROR")
        row["localityId"] = oid(str(row["localityId"]))
        row["year"] = int(row["year"])
        row["quarter"] = int(row["quarter"])
        if row["quarter"] < 1 or row["quarter"] > 4:
            api_error(400, "Quarter must be between 1 and 4", "VALIDATION_ERROR")
        if row["averagePricePerSqft"] <= 0:
            api_error(400, "Average price must be positive", "VALIDATION_ERROR")
        row["verificationStatus"] = row.get("verificationStatus", "PENDING")
        if row["verificationStatus"] not in allowed_status:
            api_error(400, "Invalid verification status", "VALIDATION_ERROR")
        now = datetime.now(timezone.utc)
        row["createdAt"] = now
        row["updatedAt"] = now
    price_history = await db_collection("pricehistories")
    result = await price_history.insert_many(body, ordered=False)
    return api_success("Price history imported", {"inserted": len(result.inserted_ids)}, status_code=201)


@app.get("/api/builders")
async def list_builders():
    builders = await db_collection("builders")
    items = await builders.find().sort("name", 1).to_list(length=1000)
    return api_success("Builders", items)


@app.post("/api/builders")
async def create_builder(body: dict, user: dict = Depends(require_roles("ADMIN", "EDITOR"))):
    builders = await db_collection("builders")
    if await builders.find_one({"name": body.get("name")}):
        api_error(409, "Builder already exists", "DUPLICATE_NAME")
    document = prepare_document(body)
    result = await builders.insert_one(document)
    document["_id"] = result.inserted_id
    return api_success("Builder created", document, status_code=201)


@app.get("/api/builders/{builder_id}")
async def builder_by_id(builder_id: str):
    builders = await db_collection("builders")
    item = await builders.find_one({"_id": oid(builder_id)})
    if not item:
        api_error(404, "Builder not found", "NOT_FOUND")
    return api_success("Builder", item)


@app.get("/api/infrastructure")
async def list_infrastructure():
    infrastructure = await db_collection("infrastructureevents")
    items = await infrastructure.find({"verificationStatus": "VERIFIED"}).sort("createdAt", -1).to_list(length=1000)
    return api_success("Verified infrastructure events", items)


@app.get("/api/infrastructure/{event_id}")
async def infrastructure_by_id(event_id: str):
    infrastructure = await db_collection("infrastructureevents")
    item = await infrastructure.find_one({"_id": oid(event_id)})
    if not item:
        api_error(404, "Infrastructure event not found", "NOT_FOUND")
    return api_success("Infrastructure event", item)


@app.post("/api/infrastructure")
async def create_infrastructure(body: dict, user: dict = Depends(require_roles("ADMIN", "ADVISOR"))):
    required = ["name", "projectType", "locality", "status", "distanceFromLocality"]
    if any(field not in body for field in required):
        api_error(400, "Missing required infrastructure fields", "VALIDATION_ERROR")
    document = prepare_document(body)
    document["locality"] = oid(str(document["locality"]))
    document["verificationStatus"] = "PENDING"
    infrastructure = await db_collection("infrastructureevents")
    result = await infrastructure.insert_one(document)
    document["_id"] = result.inserted_id
    return api_success("Infrastructure event submitted for verification", document, status_code=201)


@app.patch("/api/infrastructure/{event_id}/verify")
async def verify_infrastructure(event_id: str, body: dict, user: dict = Depends(require_roles("ADMIN"))):
    if body.get("verificationStatus") not in ["VERIFIED", "REJECTED"]:
        api_error(400, "Invalid verification status", "VALIDATION_ERROR")
    infrastructure = await db_collection("infrastructureevents")
    item = await infrastructure.find_one_and_update(
        {"_id": oid(event_id)},
        {"$set": {
            "verificationStatus": body["verificationStatus"],
            "approvedBy": oid(user["_id"]),
            "approvedAt": datetime.now(timezone.utc),
        }},
        return_document=ReturnDocument.AFTER,
    )
    if not item:
        api_error(404, "Infrastructure event not found", "NOT_FOUND")
    return api_success("Verification status updated", item)


def distance_multiplier(distance_km: float) -> float:
    if distance_km <= 1:
        return 1
    if distance_km <= 3:
        return 0.5 + (1 - (distance_km - 1) / 2) * 0.5
    if distance_km <= 5:
        return max(0, 0.5 * (5 - distance_km) / 2)
    return 0


def status_multiplier(status: str) -> float:
    return {"ANNOUNCED": 0.25, "APPROVED": 0.5, "UNDER_CONSTRUCTION": 0.8, "OPENED": 1}.get(status, 0)


def fade_multiplier(status: str, completion_date: Optional[datetime]) -> float:
    if status != "OPENED" or not completion_date:
        return 1
    now = datetime.now(timezone.utc)
    if completion_date.tzinfo is None:
        completion_date = completion_date.replace(tzinfo=timezone.utc)
    years_after = (now - completion_date).total_seconds() / (365.25 * 24 * 60 * 60)
    if years_after <= 0:
        return 1
    if years_after >= 3:
        return 0
    return 1 - years_after / 3


async def calculate_forecast(locality_id: str, amount: float, property_type: str, horizon: int):
    localities = await db_collection("localities")
    locality = await localities.find_one({"_id": oid(locality_id)})
    if not locality:
        return {"insufficient": True, "reason": "Locality not found"}
    city_growth = os.getenv("VERIFIED_CITY_GROWTH_PERCENT")
    price_history = await db_collection("pricehistories")
    history = await price_history.find({
        "localityId": oid(locality_id),
        "propertyType": property_type,
        "verificationStatus": "VERIFIED",
    }).sort([("year", 1), ("quarter", 1)]).to_list(length=1000)
    if not city_growth or len(history) < 8 or not locality.get("currentPricePerSqft"):
        return {
            "insufficient": True,
            "reason": "Insufficient verified supporting data",
            "locality": locality["name"],
            "required": "At least 8 verified local observations and a verified city growth index",
        }
    g_city = float(city_growth) / 100
    rates = []
    for index in range(1, len(history)):
        item = history[index]
        previous = history[index - 1]
        elapsed = (item["year"] - previous["year"]) + (item["quarter"] - previous["quarter"]) / 4
        if elapsed > 0:
            rates.append((item["averagePricePerSqft"] / previous["averagePricePerSqft"]) ** (1 / elapsed) - 1)
    locality_growth = sum(rates) / len(rates) if rates else g_city
    momentum = max(-0.02, min(0.02, (locality_growth - g_city) / 2))
    infrastructure = await db_collection("infrastructureevents")
    infra_events = await infrastructure.find({
        "locality": oid(locality_id),
        "verificationStatus": "VERIFIED",
        "status": {"$in": ["ANNOUNCED", "APPROVED", "UNDER_CONSTRUCTION", "OPENED"]},
    }).to_list(length=1000)
    infra_uplift = 0
    drivers = []
    for event in infra_events:
        max_weight = 0.015 if event["projectType"] in ["METRO", "IT_PARK"] else (
            0.01 if event["projectType"] in ["ROAD", "AIRPORT", "RAIL"] else (
                0.005 if event["projectType"] in ["MALL", "HOSPITAL", "SCHOOL"] else 0
            )
        )
        uplift = max_weight * status_multiplier(event["status"]) * distance_multiplier(float(event.get("distanceFromLocality", 99))) * fade_multiplier(
            event["status"], event.get("expectedCompletionDate")
        )
        infra_uplift += uplift
        drivers.append({
            "name": event["name"], "type": event["projectType"], "status": event["status"],
            "annualUplift": uplift, "sourceUrl": event.get("sourceUrl"),
        })
    infra_uplift = min(0.04, infra_uplift)
    supply_penalty = min(0.02, max(0, float(locality.get("supplyPressure", 0)) / 100) * 0.02)
    likely_annual = g_city + infra_uplift + momentum - supply_penalty
    mean = sum(rates) / len(rates) if rates else 0
    variance = sum((rate - mean) ** 2 for rate in rates) / (len(rates) - 1) if len(rates) > 1 else 0
    volatility = math.sqrt(variance)
    low_annual = likely_annual - max(0.035, min(0.08, volatility))
    high_annual = likely_annual + max(0.035, min(0.08, volatility))

    def project(rate: float):
        value = amount
        result = []
        for year in range(1, horizon + 1):
            value *= 1 + max(-0.25, min(0.25, rate))
            result.append({"year": year, "value": round(value)})
        return result

    low = project(low_annual)
    likely = project(likely_annual)
    high = project(high_annual)
    annual_rent = None
    if locality.get("currentRentPerSqft"):
        annual_rent = float(locality["currentRentPerSqft"]) * 12 * (amount / float(locality["currentPricePerSqft"]))
    result = {
        "locality": locality["name"],
        "initialAmount": amount,
        "currency": "INR",
        "propertyType": property_type,
        "selectedHorizon": horizon,
        "forecast": {"low": low[-1]["value"], "likely": likely[-1]["value"], "high": high[-1]["value"]},
        "yearlyForecast": [
            {"year": year + 1, "low": low[year]["value"], "likely": likely[year]["value"], "high": high[year]["value"]}
            for year in range(horizon)
        ],
        "rental": {
            "monthlyRent": round(annual_rent / 12) if annual_rent else None,
            "annualRent": round(annual_rent) if annual_rent else None,
            "grossYield": round((annual_rent / amount) * 100, 2) if annual_rent else None,
        },
        "confidence": "HIGH" if len(history) >= 16 and drivers else "MEDIUM" if len(history) >= 8 else "LOW",
        "drivers": drivers,
        "dataSources": list(set(item["source"] for item in history if item.get("source"))),
        "modelVersion": "1.0.0",
        "lastUpdated": datetime.now(timezone.utc).isoformat(),
    }
    return {"insufficient": False, "data": result}


@app.get("/api/forecast")
async def public_forecast(locality: str, amount: float, years: int = 5, type: str = "apartment"):
    localities = await db_collection("localities")
    locality_doc = await localities.find_one({"slug": locality.lower()})
    if not locality_doc:
        api_error(404, "Locality not found", "NOT_FOUND")
    if amount <= 0 or amount > 100_000_000_000:
        api_error(400, "Amount must be a positive reasonable value", "VALIDATION_ERROR")
    if years not in [3, 5, 7, 10, 15, 20]:
        api_error(400, "Years must be 3, 5, 7, 10, 15 or 20", "VALIDATION_ERROR")
    result = await calculate_forecast(str(locality_doc["_id"]), amount, type, years)
    if result["insufficient"]:
        return Response(
            content=__import__("json").dumps({"success": False, "message": "Insufficient verified data for a forecast", "data": result, "meta": {}}),
            status_code=422,
            media_type="application/json",
        )
    audits = await db_collection("forecastaudits")
    await audits.insert_one({
        "locality": locality_doc["_id"],
        "inputAmount": amount,
        "propertyType": type,
        "selectedHorizon": years,
        "completeForecastResult": result["data"],
        "modelVersion": "1.0.0",
        "timestamp": datetime.now(timezone.utc),
    })
    return api_success("Forecast calculated", result["data"])


@app.get("/api/forecast/localities")
async def forecast_localities():
    localities = await db_collection("localities")
    items = await localities.find({"isActive": True}).sort("name", 1).to_list(length=1000)
    selected = [{key: item.get(key) for key in ("name", "slug", "city", "state", "currentPricePerSqft", "confidenceLevel")} for item in items]
    return api_success("Forecast localities", selected)


@app.get("/api/forecast/history/{locality_id}")
async def forecast_history(locality_id: str):
    forecasts = await db_collection("forecasts")
    items = await forecasts.find({"localityId": oid(locality_id)}).sort("generatedAt", -1).limit(50).to_list(length=50)
    return api_success("Forecast history", items)


class CalculateForecastInput(BaseModel):
    localityId: str
    amount: float = Field(gt=0, le=100_000_000_000)
    propertyType: str = Field(min_length=2)
    years: int = Field(ge=1, le=20)


@app.post("/api/forecast/calculate")
async def calculate_forecast_endpoint(body: CalculateForecastInput):
    result = await calculate_forecast(body.localityId, body.amount, body.propertyType, body.years)
    if result["insufficient"]:
        return Response(
            content=__import__("json").dumps({"success": False, "message": "Insufficient verified data", "data": result, "meta": {}}),
            status_code=422,
            media_type="application/json",
        )
    forecasts = await db_collection("forecasts")
    await forecasts.insert_one({
        "localityId": oid(body.localityId),
        "propertyType": body.propertyType,
        "baseAmount": body.amount,
        "forecastYears": list(range(1, body.years + 1)),
        "generatedAt": datetime.now(timezone.utc),
        "lastUpdatedAt": datetime.now(timezone.utc),
        "modelVersion": "1.0.0",
        **{key: value for key, value in result["data"].items()},
    })
    return api_success("Forecast calculated", result["data"])


@app.get("/api/forecast/{locality_id}")
async def latest_forecast(locality_id: str):
    forecasts = await db_collection("forecasts")
    item = await forecasts.find_one({"localityId": oid(locality_id)}, sort=[("generatedAt", -1)])
    return api_success("Latest forecast", item)


@app.post("/api/forecast/admin/forecast/recalculate")
async def recalculate_forecast(user: dict = Depends(require_roles("ADMIN"))):
    return api_success("Forecast recalculation is queued", {"queued": True})


class ReportInput(BaseModel):
    customer: Optional[dict] = None
    propertyId: Optional[str] = None
    localityId: Optional[str] = None
    leadId: Optional[str] = None
    forecastSnapshot: Optional[dict] = None
    loanAssumptions: Optional[dict] = None


@app.post("/api/reports/generate")
async def generate_report(body: ReportInput, user: dict = Depends(require_roles("ADMIN", "ADVISOR"))):
    reports = await db_collection("reports")
    document = body.model_dump(exclude_none=True)
    for key in ("propertyId", "localityId", "leadId"):
        if document.get(key):
            document[key] = oid(document[key])
    document["advisorId"] = oid(user["_id"])
    document["createdAt"] = datetime.now(timezone.utc)
    document["updatedAt"] = datetime.now(timezone.utc)
    result = await reports.insert_one(document)
    document["_id"] = result.inserted_id
    return api_success("Report created", document, status_code=201)


@app.post("/api/admin/reports/generate")
async def generate_admin_report(body: ReportInput, user: dict = Depends(require_roles("ADMIN", "ADVISOR"))):
    return await generate_report(body, user)


@app.get("/api/reports")
async def list_reports(user: dict = Depends(require_roles("ADMIN"))):
    reports = await db_collection("reports")
    items = await reports.find().sort("createdAt", -1).to_list(length=1000)
    return api_success("Reports", items)


@app.get("/api/admin/reports")
async def list_admin_reports(user: dict = Depends(require_roles("ADMIN"))):
    return await list_reports(user)


@app.get("/api/reports/{report_id}")
async def report_by_id(report_id: str, user: dict = Depends(get_current_user)):
    reports = await db_collection("reports")
    item = await reports.find_one({"_id": oid(report_id)})
    if not item:
        api_error(404, "Report not found", "NOT_FOUND")
    return api_success("Report", item)


@app.get("/api/reports/{report_id}/download")
async def download_report(report_id: str, user: dict = Depends(get_current_user)):
    reports = await db_collection("reports")
    report = await reports.find_one({"_id": oid(report_id)})
    if not report:
        api_error(404, "Report not found", "NOT_FOUND")
    buffer = io.BytesIO()
    pdf = canvas.Canvas(buffer)
    pdf.setFont("Helvetica-Bold", 20)
    pdf.drawCentredString(300, 770, "Elevate Realty")
    pdf.setFont("Helvetica", 12)
    pdf.drawString(50, 730, "Forecast and Investment Report")
    pdf.drawString(50, 700, f"Report ID: {report['_id']}")
    pdf.drawString(50, 670, f"Customer: {(report.get('customer') or {}).get('fullName', 'Not provided')}")
    text = pdf.beginText(50, 630)
    text.setFont("Helvetica", 9)
    for line in __import__("json").dumps(report.get("forecastSnapshot", {}), indent=2).splitlines():
        text.textLine(line[:100])
    pdf.drawText(text)
    pdf.setFont("Helvetica", 9)
    pdf.drawString(50, 40, "This report is indicative. Past performance does not guarantee future returns.")
    pdf.save()
    buffer.seek(0)
    headers = {"Content-Disposition": f'attachment; filename="elevate-report-{report["_id"]}.pdf"'}
    return StreamingResponse(buffer, media_type="application/pdf", headers=headers)


@app.post("/api/analytics/track")
async def track_analytics(body: dict):
    allowed = ["Lead created", "Property enquiry", "Contact submission", "Forecast generated", "Forecast PDF downloaded", "Advisor contact request", "Property viewed"]
    event_name = body.get("eventName", "")
    if event_name not in allowed:
        api_error(400, "Unknown analytics event", "VALIDATION_ERROR")
    return api_success("Event accepted", {"eventName": event_name, "eventId": body.get("eventId") or str(uuid.uuid4())})


@app.get("/api/admin/dashboard/overview")
async def dashboard_overview(user: dict = Depends(require_roles("ADMIN"))):
    properties = await db_collection("properties")
    leads = await db_collection("leads")
    total_properties = await properties.count_documents({})
    active_listings = await properties.count_documents({"status": "AVAILABLE"})
    total_leads = await leads.count_documents({})
    new_leads = await leads.count_documents({"status": "NEW"})
    contacted = await leads.count_documents({"status": "CONTACTED"})
    site_visits = await leads.count_documents({"status": "SITE_VISIT"})
    closed = await leads.count_documents({"status": "CLOSED"})
    conversion = round((closed / total_leads) * 100, 2) if total_leads else 0
    return api_success("Dashboard overview", {
        "totalProperties": total_properties,
        "activeListings": active_listings,
        "totalLeads": total_leads,
        "newLeads": new_leads,
        "contacted": contacted,
        "siteVisits": site_visits,
        "closed": closed,
        "conversionRate": conversion,
    })


@app.get("/api/admin/dashboard/leads")
async def dashboard_leads(user: dict = Depends(require_roles("ADMIN"))):
    leads = await db_collection("leads")
    by_status = await leads.aggregate([{"$group": {"_id": "$status", "count": {"$sum": 1}}}]).to_list(length=100)
    by_source = await leads.aggregate([{"$group": {"_id": "$source", "count": {"$sum": 1}}}]).to_list(length=100)
    by_locality = await leads.aggregate([
        {"$match": {"localityId": {"$ne": None}}},
        {"$group": {"_id": "$localityId", "count": {"$sum": 1}}},
    ]).to_list(length=100)
    return api_success("Lead dashboard", {"byStatus": by_status, "bySource": by_source, "byLocality": by_locality})


@app.get("/api/admin/dashboard/properties")
async def dashboard_properties(user: dict = Depends(require_roles("ADMIN"))):
    properties = await db_collection("properties")
    popular = await properties.find({"status": "AVAILABLE"}).sort([("featured", -1), ("createdAt", -1)]).limit(10).to_list(length=10)
    return api_success("Property dashboard", {"popular": popular})


@app.get("/api/admin/dashboard/forecasts")
async def dashboard_forecasts(user: dict = Depends(require_roles("ADMIN"))):
    forecasts = await db_collection("forecasts")
    return api_success("Forecast dashboard", {"total": await forecasts.count_documents({})})


@app.get("/api/admin/dashboard/revenue")
async def dashboard_revenue(user: dict = Depends(require_roles("ADMIN"))):
    leads = await db_collection("leads")
    return api_success("Revenue dashboard", {"closedLeads": await leads.count_documents({"status": "CLOSED"})})
