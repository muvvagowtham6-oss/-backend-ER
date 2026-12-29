import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MongoMemoryServer } from "mongodb-memory-server";
import { app } from "../src/app";
import { Lead } from "../src/modules/leads/lead.model";

describe("MongoDB-backed API", () => {
  let database: MongoMemoryServer;
  let server: ReturnType<typeof app.listen>;
  let baseUrl: string;
  let leadId: mongoose.Types.ObjectId | undefined;

  beforeAll(async () => {
    database = await MongoMemoryServer.create({ instance: { startupTimeoutMS: 60000 } });
    await mongoose.connect(database.getUri());
    server = app.listen(0);
    await new Promise<void>((resolve, reject) => {
      server.once("listening", resolve);
      server.once("error", reject);
    }, 60000);
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Test server did not bind to a TCP port");
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    if (leadId) await Lead.deleteOne({ _id: leadId });
    if (server) await new Promise<void>(resolve => server.close(() => resolve()));
    if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
    if (database) await database.stop();
  });

  it("reports the connected database and serves existing property reads", async () => {
    const healthResponse = await fetch(`${baseUrl}/api/health`);
    expect(healthResponse.status).toBe(200);
    expect(await healthResponse.json()).toMatchObject({
      success: true,
      message: "Elevate Realty backend is running",
      database: { status: "connected" }
    });

    const propertyResponse = await fetch(`${baseUrl}/api/properties`);
    expect(propertyResponse.status).toBe(200);
    expect(await propertyResponse.json()).toMatchObject({
      success: true,
      message: "Properties retrieved",
      data: []
    });
  });

  it("creates, reads, updates, and deletes an enquiry in MongoDB", async () => {
    const response = await fetch(`${baseUrl}/api/leads/contact`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        fullName: "Database Smoke Test",
        phone: "9876543210",
        leadType: "CONTACT",
        message: "Temporary integration-test enquiry"
      })
    });
    expect(response.status).toBe(201);
    const created = await response.json() as { data: { id: string } };
    leadId = new mongoose.Types.ObjectId(created.data.id);

    const insertedLead = await Lead.findById(leadId);
    expect(insertedLead?.fullName).toBe("Database Smoke Test");

    await Lead.updateOne({ _id: leadId }, { $set: { status: "CONTACTED" } });
    expect((await Lead.findById(leadId))?.status).toBe("CONTACTED");

    await Lead.deleteOne({ _id: leadId });
    expect(await Lead.findById(leadId)).toBeNull();
    leadId = undefined;
  });

  it("returns HTTP 503 when MongoDB is disconnected", async () => {
    await mongoose.disconnect();
    const response = await fetch(`${baseUrl}/api/health`);
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      success: false,
      database: { status: "disconnected" }
    });
  });
});
