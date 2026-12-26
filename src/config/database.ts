import { MongoClient, type Db } from "mongodb";
import { env } from "./env.js";

// One MongoClient per process, created lazily once and reused for every request.
let clientPromise: Promise<MongoClient> | null = null;
let db: Db | null = null;

export function getClient(): Promise<MongoClient> {
  if (!clientPromise) {
    const client = new MongoClient(env.mongoUri, { serverSelectionTimeoutMS: 8000 });
    clientPromise = client.connect();
    clientPromise.catch(() => { clientPromise = null; });
  }
  return clientPromise;
}

export async function getDb(): Promise<Db> {
  if (db) return db;
  const client = await getClient();
  db = client.db(env.mongoDbName);
  return db;
}

export async function pingDb(): Promise<boolean> {
  try {
    const database = await getDb();
    await database.command({ ping: 1 });
    return true;
  } catch {
    return false;
  }
}

export async function initIndexes(): Promise<void> {
  const database = await getDb();
  await Promise.all([
    database.collection("users").createIndex({ email: 1 }, { unique: true, sparse: true }),
    database.collection("users").createIndex({ role: 1 }),
    database.collection("menuItems").createIndex({ vendorId: 1, status: 1 }),
    database.collection("menuItems").createIndex({ status: 1, category: 1, location: 1 }),
    database.collection("menuItems").createIndex({ status: 1, category: 1, createdAt: -1 }),
    database.collection("menuItems").createIndex({ status: 1, createdAt: -1 }),
    database.collection("menuItems").createIndex({ status: 1, price: 1 }),
    database.collection("orders").createIndex({ customerId: 1, createdAt: -1 }),
    database.collection("orders").createIndex({ vendorId: 1, status: 1 }),
    database.collection("orders").createIndex({ itemId: 1, customerId: 1, deliveryDate: 1 }),
    database.collection("transactions").createIndex({ stripeSessionId: 1 }, { unique: true, sparse: true }),
    database.collection("transactions").createIndex({ vendorId: 1, createdAt: -1 }),
  ]);
}
