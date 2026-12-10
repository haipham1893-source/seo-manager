// Child process for the crash test: writes websites as fast as it can until killed.
import { openDatabase } from "../../src/db/client.js";
import { WebsitesRepo } from "../../src/repos/websites.js";
import { ensureDevice } from "../../src/sync/device.js";
import { SyncWriter } from "../../src/sync/outbox.js";

const file = process.argv[2]!;
const opened = openDatabase(file);
const device = ensureDevice(opened.db, "crash-test");
const repo = new WebsitesRepo(opened.db, new SyncWriter(opened.db, device.deviceId));
let i = 0;
process.stdout.write("started\n");
for (;;) {
  const w = repo.create({ name: `Site ${i}`, url: `https://s${process.pid}-${i}.example.com` });
  if (i % 3 === 0) repo.update(w.id, { notes: `n${i}` });
  if (i % 5 === 0) repo.remove(w.id);
  i++;
}
