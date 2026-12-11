import fs from "node:fs";
import path from "node:path";

/**
 * Where the master key lives. Never in the database.
 * Production: <dataDir>/secrets.json with mode 600 inside the Docker volume. Back it up with the DB:
 * without it the encrypted secrets in the DB cannot be read.
 */
export interface SecretStore {
  get(name: string): Promise<string | null>;
  set(name: string, value: string): Promise<void>;
  delete(name: string): Promise<void>;
}

export class FileSecretStore implements SecretStore {
  constructor(private readonly file: string) {}

  private read(): Record<string, string> {
    try {
      return JSON.parse(fs.readFileSync(this.file, "utf8")) as Record<string, string>;
    } catch {
      return {};
    }
  }

  private write(m: Record<string, string>): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(m), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }

  async get(name: string) {
    return this.read()[name] ?? null;
  }
  async set(name: string, value: string) {
    this.write({ ...this.read(), [name]: value });
  }
  async delete(name: string) {
    const m = this.read();
    delete m[name];
    this.write(m);
  }
}

/** For tests only: forgets everything when the process exits. */
export class MemorySecretStore implements SecretStore {
  private readonly m = new Map<string, string>();
  async get(name: string) {
    return this.m.get(name) ?? null;
  }
  async set(name: string, value: string) {
    this.m.set(name, value);
  }
  async delete(name: string) {
    this.m.delete(name);
  }
}
