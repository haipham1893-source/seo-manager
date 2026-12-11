import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const localMeta = sqliteTable("local_meta", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

export const syncOutbox = sqliteTable("sync_outbox", {
  seq: integer("seq").primaryKey({ autoIncrement: true }),
  eventId: text("event_id").notNull().unique(),
  deviceId: text("device_id").notNull(),
  hlc: text("hlc").notNull(),
  entity: text("entity").notNull(),
  entityId: text("entity_id").notNull(),
  op: text("op", { enum: ["insert", "update", "delete"] }).notNull(),
  fields: text("fields").notNull(),
  schemaVersion: integer("schema_version").notNull(),
  createdAt: text("created_at").notNull(),
  sentAt: text("sent_at"),
});

export const syncFieldClock = sqliteTable("sync_field_clock", {
  entity: text("entity").notNull(),
  entityId: text("entity_id").notNull(),
  field: text("field").notNull(),
  hlc: text("hlc").notNull(),
});

export const websites = sqliteTable("websites", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  url: text("url").notNull(),
  notes: text("notes").notNull().default(""),
  priority: integer("priority").notNull().default(2),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
  updatedByDevice: text("updated_by_device").notNull(),
  hlc: text("hlc").notNull(),
  deletedAt: text("deleted_at"),
  version: integer("version").notNull().default(1),
});

export const secrets = sqliteTable("secrets", {
  id: text("id").primaryKey(),
  ownerEntity: text("owner_entity").notNull(),
  ownerId: text("owner_id").notNull(),
  name: text("name").notNull(),
  ciphertext: text("ciphertext").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export type Website = typeof websites.$inferSelect;

export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  username: text("username").notNull(),
  passwordHash: text("password_hash").notNull(),
  createdAt: text("created_at").notNull(),
});

export const sessions = sqliteTable("sessions", {
  tokenHash: text("token_hash").primaryKey(),
  userId: text("user_id").notNull(),
  createdAt: text("created_at").notNull(),
  expiresAt: text("expires_at").notNull(),
  lastSeenAt: text("last_seen_at").notNull(),
  ip: text("ip").notNull().default(""),
  userAgent: text("user_agent").notNull().default(""),
});
