import { randomUUID } from "node:crypto";
import { lstat, mkdir, open, readFile, unlink } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { restrictPrivateFile, verifyPrivateTokenFile } from "../../installer/installation-client.mjs";

export const GATEWAY = "https://xiaoyeai.cn";
const KEYS = /^wb_live_[\w-]{8}_[\w-]{32}$/;
const SAFE_ERRORS = new Set(["invalid_installation_token", "installation_token_expired", "installation_token_used",
  "invalid_session", "account_suspended", "api_key_invalid", "rate_limited"]);

async function profilePath(home, id, create) {
  if (!/^[a-f0-9-]{36}$/.test(id)) throw Error("invalid_profile");
  const dir = join(home, ".xiaoye-credentials");
  if (create) await mkdir(dir, { recursive: true, mode: 0o700 });
  const info = await lstat(dir);
  if (!info.isDirectory() || (process.platform !== "win32" && (info.uid !== process.getuid() || (info.mode & 0o077)))) {
    throw Error("profile_directory_not_private");
  }
  return join(dir, id + ".key");
}

export async function readProfile(id, home = homedir()) {
  const file = await profilePath(home, id, false);
  const info = await lstat(file);
  if (!info.isFile() || info.nlink !== 1 || info.size > 128 ||
      (process.platform === "win32" ? !await verifyPrivateTokenFile(file) : info.uid !== process.getuid() || (info.mode & 0o077))) {
    throw Error("profile_not_private");
  }
  const key = await readFile(file, "utf8");
  if (!KEYS.test(key)) throw Error("invalid_profile");
  return key;
}

export async function provision({ token, entry, home = homedir(), fetchImpl = fetch }) {
  if (!/^wb_install_[\w-]{8}_[\w-]{32}$/.test(token)) throw Error("invalid_installation_token");
  const id = randomUUID();
  const file = await profilePath(home, id, true);
  // Reserve a unique private file before consuming the one-time code.
  const handle = await open(file, "wx", 0o600);
  try {
    await restrictPrivateFile(file);
    if (!await verifyPrivateTokenFile(file)) throw Error("profile_not_private");
    const res = await fetchImpl(GATEWAY + "/v1/installations/exchange", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(15000),
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ installation_token: token })
    });
    const data = await res.json();
    if (!res.ok) throw Error(SAFE_ERRORS.has(data?.error?.code) ? data.error.code : "exchange_failed");
    if (typeof data.api_key !== "string" || !KEYS.test(data.api_key) || data.gateway_url !== GATEWAY) throw Error("invalid_exchange");
    await handle.writeFile(data.api_key);
    await handle.close();
    return { command: process.execPath, args: [entry, "--profile", id] };
  } catch (error) {
    await handle.close().catch(() => {});
    await unlink(file).catch(() => {});
    throw error;
  }
}

export function safeFailure(error) {
  return SAFE_ERRORS.has(error?.message) || [
    "profile_not_private", "profile_directory_not_private", "private_file_acl_failed", "invalid_profile",
    "unsupported_node", "invalid_arguments", "invalid_exchange", "exchange_failed"
  ].includes(error?.message) ? error.message : "local_setup_or_connection_failed";
}
