/**
 * Finds the newest app release on GitHub Releases.
 * The repo may be private: then a read-only token (stored in the Vault) is sent as Authorization.
 * The desktop shell asks for this through /internal/update-source and feeds the result to the Tauri updater.
 */
export interface UpdateSource {
  tag: string;
  /** API URL of the release's latest.json asset. Fetch it with Accept: application/octet-stream. */
  endpoint: string;
}

export class GithubError extends Error {
  constructor(public readonly kind: "auth" | "unreachable" | "bad_response", message: string) {
    super(message);
  }
}

export const UPDATE_MANIFEST_NAME = "latest.json";

export async function findUpdateSource(opts: {
  apiBase: string;
  repo: string;
  token: string | null;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<UpdateSource | null> {
  const f = opts.fetchImpl ?? fetch;
  const headers: Record<string, string> = {
    accept: "application/vnd.github+json",
    "user-agent": "seo-manager-updater",
    "x-github-api-version": "2022-11-28",
  };
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  let res: Response;
  try {
    res = await f(`${opts.apiBase}/repos/${opts.repo}/releases/latest`, {
      headers,
      signal: AbortSignal.timeout(opts.timeoutMs ?? 15000),
    });
  } catch (e) {
    throw new GithubError("unreachable", e instanceof Error ? e.message : String(e));
  }
  // A private repo answers 404 to requests without a valid token, same as "no release yet".
  if (res.status === 404) {
    if (!opts.token) throw new GithubError("auth", "repo not visible without a token");
    return null;
  }
  if (res.status === 401 || res.status === 403) throw new GithubError("auth", `GitHub answered ${res.status}`);
  if (!res.ok) throw new GithubError("bad_response", `GitHub answered ${res.status}`);
  const body = (await res.json()) as { tag_name?: string; assets?: { name: string; url: string }[] };
  const asset = body.assets?.find((a) => a.name === UPDATE_MANIFEST_NAME);
  if (!body.tag_name || !asset) return null;
  return { tag: body.tag_name, endpoint: asset.url };
}
