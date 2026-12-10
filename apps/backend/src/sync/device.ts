import { newId } from "@seo/core";
import type { Db } from "../db/client.js";
import { getMeta, setMeta } from "../db/meta.js";

export interface DeviceInfo {
  deviceId: string;
  deviceName: string;
  createdAt: string;
}

/** Each installation gets its own id on first start. It never changes, even if the machine is renamed. */
export function ensureDevice(db: Db, deviceName: string): DeviceInfo {
  return db.transaction((tx) => {
    let deviceId = getMeta(tx, "device_id");
    let createdAt = getMeta(tx, "device_created_at");
    if (!deviceId || !createdAt) {
      deviceId = newId();
      createdAt = new Date().toISOString();
      setMeta(tx, "device_id", deviceId);
      setMeta(tx, "device_created_at", createdAt);
    }
    setMeta(tx, "device_name", deviceName);
    return { deviceId, deviceName, createdAt };
  });
}
