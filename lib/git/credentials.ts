import type { ProviderId } from "./types";

const SECRET_ENV_KEYS = ["AZURE_DEVOPS_PAT", "GITHUB_TOKEN", "GITHUB_FALLBACK_TOKEN"];

// Cursor and VS Code inject these into the dev server. Git then calls their
// askpass helper, which connects to a named pipe owned by the editor. That
// pipe is often already gone, and an empty reply makes GitHub reject the request.
const EDITOR_ASKPASS_ENV = [
  "GIT_ASKPASS",
  "SSH_ASKPASS",
  "SSH_ASKPASS_REQUIRE",
  "VSCODE_GIT_ASKPASS_NODE",
  "VSCODE_GIT_ASKPASS_MAIN",
  "VSCODE_GIT_ASKPASS_EXTRA_ARGS",
  "VSCODE_GIT_ASKPASS_PIPE",
  "VSCODE_GIT_ASKPASS_TYPE",
  "VSCODE_GIT_IPC_HANDLE",
  "VSCODE_GIT_IPC_AUTH_TOKEN",
];

export function authorizationHeader(provider: ProviderId, token: string): string {
  if (provider === "azure-devops") {
    const encoded = Buffer.from(`:${token}`, "utf8").toString("base64");
    return `AUTHORIZATION: Basic ${encoded}`;
  }
  // GitHub's git HTTP endpoint advertises Basic auth and rejects Bearer.
  const encoded = Buffer.from(`x-access-token:${token}`, "utf8").toString("base64");
  return `AUTHORIZATION: Basic ${encoded}`;
}

export function bareCloneArgs(cleanUrl: string, dest: string): string[] {
  return ["clone", "--bare", cleanUrl, dest];
}

/**
 * Child environment for one git process. The secret is placed only in
 * GIT_CONFIG_VALUE_0. Callers must not log this object.
 */
export function gitCommandEnv(
  provider: ProviderId,
  token: string | undefined,
  network: boolean,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  const dropped = new Set(
    [...SECRET_ENV_KEYS, ...EDITOR_ASKPASS_ENV].map((key) => key.toLowerCase()),
  );
  for (const key of Object.keys(env)) {
    if (key.startsWith("GIT_CONFIG_") || dropped.has(key.toLowerCase())) delete env[key];
  }
  env.GIT_TERMINAL_PROMPT = "0";

  const keys: Array<[string, string]> = [];
  if (network && token) {
    keys.push(["http.extraheader", authorizationHeader(provider, token)]);
  }
  keys.push(["credential.helper", ""]);
  keys.push(["core.askPass", ""]);
  keys.push(["core.quotePath", "false"]);

  env.GIT_CONFIG_COUNT = String(keys.length);
  keys.forEach(([key, value], index) => {
    env[`GIT_CONFIG_KEY_${index}`] = key;
    env[`GIT_CONFIG_VALUE_${index}`] = value;
  });
  return env;
}

export function redact(text: string, secrets: readonly string[] = []): string {
  const kept = text
    .split(/\r?\n/)
    .filter((line) => !/authorization/i.test(line));
  let out = kept.join("\n");
  for (const secret of secrets) {
    if (!secret) continue;
    out = out.split(secret).join("[REDACTED]");
  }
  return out;
}

export function assertCleanCloneUrl(cleanUrl: string, secret?: string): void {
  if (secret && cleanUrl.includes(secret)) {
    throw new Error("Clone URL must not contain a credential");
  }
  let parsed: URL;
  try {
    parsed = new URL(cleanUrl);
  } catch {
    throw new Error("Clone URL must be https");
  }
  if (parsed.protocol !== "https:") throw new Error("Clone URL must be https");
  if (parsed.username || parsed.password) {
    throw new Error("Clone URL must not contain userinfo");
  }
  if (parsed.search || parsed.hash) {
    throw new Error("Clone URL must not contain a query");
  }
}

export function assertCleanRemoteUrl(
  actual: string,
  expectedClean: string,
  secret?: string,
): void {
  const value = actual.trim();
  if (secret && value.includes(secret)) {
    throw new Error("remote.origin.url contains a credential");
  }
  if (value !== expectedClean) {
    throw new Error("remote.origin.url is not the clean canonical URL");
  }
}
