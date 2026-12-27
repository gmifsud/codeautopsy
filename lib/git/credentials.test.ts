import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  assertCleanCloneUrl,
  assertCleanRemoteUrl,
  bareCloneArgs,
  gitCommandEnv,
  redact,
} from "./credentials";

const PAT = "fixture-pat-super-secret-value";
const CLEAN = "https://dev.azure.com/contoso/Website/_git/storefront";

function decodeHeader(header: string): string {
  const prefix = "AUTHORIZATION: Basic ";
  assert.ok(header.startsWith(prefix));
  return Buffer.from(header.slice(prefix.length), "base64").toString("utf8");
}

describe("git credentials", () => {
  it("keeps the fixture PAT out of clone args and the logged command", () => {
    const previous = process.env.AZURE_DEVOPS_PAT;
    process.env.AZURE_DEVOPS_PAT = PAT;
    try {
      const dest = "C:\\cache\\repo.git";
      const args = bareCloneArgs(CLEAN, dest);
      const env = gitCommandEnv("azure-devops", PAT, true);
      const logged = `git ${args.join(" ")}`;

      assert.ok(args.includes(CLEAN));
      assert.equal(args.includes("--config"), false);
      assert.equal(args.join(" ").includes(PAT), false);
      assert.equal(logged.includes(PAT), false);
      assert.equal(env.AZURE_DEVOPS_PAT, undefined);
      assert.equal(env.GIT_TERMINAL_PROMPT, "0");
      assert.equal(env.GIT_CONFIG_KEY_0, "http.extraheader");
      assert.equal(env.GIT_CONFIG_KEY_1, "credential.helper");
      assert.equal(env.GIT_CONFIG_VALUE_1, "");
      assert.match(String(env.GIT_CONFIG_VALUE_0), /^AUTHORIZATION: Basic /);
      assert.equal(decodeHeader(String(env.GIT_CONFIG_VALUE_0)), `:${PAT}`);
      assert.equal(env.GIT_CONFIG_KEY_2, "core.askPass");
      assert.equal(env.GIT_CONFIG_VALUE_2, "");

      const leakedKeys = Object.entries(env)
        .filter(([key, value]) => key !== "GIT_CONFIG_VALUE_0" && String(value ?? "").includes(PAT))
        .map(([key]) => key);
      assert.deepEqual(leakedKeys, []);
    } finally {
      if (previous === undefined) delete process.env.AZURE_DEVOPS_PAT;
      else process.env.AZURE_DEVOPS_PAT = previous;
    }
  });

  it("authenticates github with basic x-access-token and drops editor askpass", () => {
    const previous = {
      GIT_ASKPASS: process.env.GIT_ASKPASS,
      SSH_ASKPASS: process.env.SSH_ASKPASS,
      SSH_ASKPASS_REQUIRE: process.env.SSH_ASKPASS_REQUIRE,
      VSCODE_GIT_ASKPASS_NODE: process.env.VSCODE_GIT_ASKPASS_NODE,
      VSCODE_GIT_ASKPASS_MAIN: process.env.VSCODE_GIT_ASKPASS_MAIN,
      VSCODE_GIT_IPC_HANDLE: process.env.VSCODE_GIT_IPC_HANDLE,
      VSCODE_GIT_IPC_AUTH_TOKEN: process.env.VSCODE_GIT_IPC_AUTH_TOKEN,
    };
    process.env.GIT_ASKPASS = "askpass.sh";
    process.env.SSH_ASKPASS = "ssh-askpass.sh";
    process.env.SSH_ASKPASS_REQUIRE = "force";
    process.env.VSCODE_GIT_ASKPASS_NODE = "node";
    process.env.VSCODE_GIT_ASKPASS_MAIN = "askpass-main.js";
    process.env.VSCODE_GIT_IPC_HANDLE = "\\\\.\\pipe\\vscode-git-dead-sock";
    process.env.VSCODE_GIT_IPC_AUTH_TOKEN = "ipc-secret";
    try {
      const env = gitCommandEnv("github", PAT, true);
      assert.equal(env.GIT_ASKPASS, undefined);
      assert.equal(env.SSH_ASKPASS, undefined);
      assert.equal(env.SSH_ASKPASS_REQUIRE, undefined);
      assert.equal(env.VSCODE_GIT_ASKPASS_NODE, undefined);
      assert.equal(env.VSCODE_GIT_ASKPASS_MAIN, undefined);
      assert.equal(env.VSCODE_GIT_IPC_HANDLE, undefined);
      assert.equal(env.VSCODE_GIT_IPC_AUTH_TOKEN, undefined);
      assert.equal(env.GIT_TERMINAL_PROMPT, "0");
      assert.equal(decodeHeader(String(env.GIT_CONFIG_VALUE_0)), `x-access-token:${PAT}`);
      assert.equal(env.GIT_CONFIG_VALUE_1, "");
      assert.equal(env.GIT_CONFIG_KEY_2, "core.askPass");
      assert.equal(env.GIT_CONFIG_VALUE_2, "");
    } finally {
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  it("redacts a fixture PAT and drops AUTHORIZATION lines", () => {
    const stderr = [
      "fatal: Authentication failed",
      PAT,
      "AUTHORIZATION: Basic abcdef",
      "remote: TF401019",
    ].join("\n");
    const cleaned = redact(stderr, [PAT]);
    assert.equal(cleaned.includes(PAT), false);
    assert.equal(/authorization/i.test(cleaned), false);
    assert.match(cleaned, /Authentication failed/);
    assert.match(cleaned, /TF401019/);
  });

  it("rejects a remote URL that contains the PAT or userinfo", () => {
    assert.throws(() => assertCleanRemoteUrl(`https://:${PAT}@dev.azure.com/contoso/Website/_git/storefront`, CLEAN, PAT));
    assert.throws(() => assertCleanRemoteUrl(`${CLEAN}.git`, CLEAN));
    assert.doesNotThrow(() => assertCleanRemoteUrl(`${CLEAN}\n`, CLEAN, PAT));
    assert.throws(() => assertCleanCloneUrl(`https://user:${PAT}@dev.azure.com/contoso/Website/_git/storefront`, PAT));
    assert.doesNotThrow(() => assertCleanCloneUrl(CLEAN, PAT));
  });
});
