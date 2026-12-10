/**
 * Where machine-local secrets live (the local master key and the sync key).
 * On Windows this is Credential Manager, which protects entries with DPAPI for the logged-in user.
 * The database never holds these keys.
 */
export interface SecretStore {
  get(name: string): Promise<string | null>;
  set(name: string, value: string): Promise<void>;
  delete(name: string): Promise<void>;
}

const SERVICE = "SeoManager";

export class KeyringSecretStore implements SecretStore {
  private mod: typeof import("@napi-rs/keyring") | null = null;

  private async entry(name: string) {
    this.mod ??= await import("@napi-rs/keyring");
    return new this.mod.Entry(SERVICE, name);
  }

  async get(name: string): Promise<string | null> {
    const e = await this.entry(name);
    return e.getPassword() ?? null;
  }

  async set(name: string, value: string): Promise<void> {
    (await this.entry(name)).setPassword(value);
  }

  async delete(name: string): Promise<void> {
    try {
      (await this.entry(name)).deletePassword();
    } catch {
      // already gone
    }
  }
}

/** For tests and CI only: forgets everything when the process exits. */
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
