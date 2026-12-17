import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, symlink, mkdtemp, readFile, writeFile, rm, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { upgradeWorkBuddyConfig } from "../../installer/config-manager.mjs";

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), "wb-upgrade-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const configPath = join(dir, "mcp.json");
  const entry = {
    command: "D:/old/runtime/node.exe", args: ["D:/old/app/src/index.mjs", "--custom"], disabled: false,
    env: { IMAGE_GATEWAY_URL: "https://xiaoyeai.cn/", IMAGE_API_KEY: "fake-key", ALLOWED_IMAGE_ROOTS: "D:/产品;E:/B", OTHER: "keep" }
  };
  const original = { setting: 7, mcpServers: { notes: { command: "other" }, "xiaoye-image": entry } };
  await writeFile(configPath, JSON.stringify(original));
  const options = { configPath, installDir: join(dir, "versions", "1.2.8"),
    mcpProbe: async () => true, fetchImpl: async () => ({ ok: true }) };
  return { original, entry, configPath, options, dir };
}

test("upgrade preserves Key, roots, other MCP and custom settings, even on repeat", async t => {
  const { original, configPath, options, entry } = await fixture(t);
  let balanceChecks = 0;
  const installed = await upgradeWorkBuddyConfig({ ...options, fetchImpl: async (url, init) => {
    assert.equal(String(url), "https://xiaoyeai.cn/v1/account/balance");
    assert.equal(init.headers.Authorization, "Bearer fake-key");
    balanceChecks++;
    return { ok: true };
  } });
  assert.equal(balanceChecks, 1);
  assert.deepEqual(JSON.parse(await readFile(installed.backupPath)), original);
  const next = JSON.parse(await readFile(configPath));
  const updated = next.mcpServers["xiaoye-image"];
  assert.match(updated.command, /versions\/1\.2\.8\/runtime\/node.exe$/);
  assert.match(updated.args[0], /versions\/1\.2\.8\/app\/src\/index.mjs$/);
  entry.command = updated.command;
  entry.args[0] = updated.args[0];
  assert.deepEqual(next, original);
  assert.equal((await upgradeWorkBuddyConfig(options)).backupPath, null);
});
test("a newer installed bridge is never downgraded", async t => {
  const { configPath, options, entry, original } = await fixture(t);
  entry.args[0] = "D:/versions/2.0.0/app/src/index.mjs";
  await writeFile(configPath, JSON.stringify(original));
  await assert.rejects(upgradeWorkBuddyConfig(options), { code: "workbuddy_config_invalid" });
  assert.deepEqual(JSON.parse(await readFile(configPath)), original);
});

test("upgrade failures and foreign gateways leave the previous configuration untouched", async t => {
  const { configPath, options, entry, original, dir } = await fixture(t);
  for (const fail of [{ mcpProbe: async () => false }, { fetchImpl: async () => ({ok:false}) },
      { restrict: async () => { throw Error("acl"); } }]) {
    await assert.rejects(upgradeWorkBuddyConfig({ ...options, ...fail }));
    assert.equal(await readFile(configPath, "utf8"), JSON.stringify(original));
    assert.deepEqual(await readdir(dir), ["mcp.json"]);
  }
  entry.env.IMAGE_GATEWAY_URL = "https://other.invalid";
  await writeFile(configPath, JSON.stringify(original));
  let calls = 0;
  await assert.rejects(upgradeWorkBuddyConfig({ ...options, fetchImpl: async () => { calls++; } }), { code: "workbuddy_config_invalid" });
  assert.equal(calls, 0);
  assert.deepEqual(JSON.parse(await readFile(configPath)), original);
});
test("never overwrite concurrent edits during a slow upgrade check", async t => {
  const { configPath, options } = await fixture(t);
  await assert.rejects(upgradeWorkBuddyConfig({ ...options, mcpProbe: async () => {
    await writeFile(configPath, '{"mcpServers":{}}');
    return true;
  }}));
  assert.equal(await readFile(configPath, "utf8"), '{"mcpServers":{}}');
});

test("Windows CLI launches the staged bridge without redeeming an install token", { skip: process.platform !== "win32" }, async t => {
  const { dir, configPath, options, entry } = await fixture(t);
  const payload = options.installDir;
  await mkdir(join(payload, "runtime"), { recursive: true });
  const { copyFile } = await import("node:fs/promises");
  await copyFile(process.execPath, join(payload, "runtime", "node.exe"));
  await symlink(resolve("."), join(payload, "app"), "junction");
  const script = [
    'globalThis.fetch=async (url, init)=>{',
    'if(url!=="https://xiaoyeai.cn/v1/account/balance" || init.headers.Authorization!=="Bearer fake-key") throw Error("unexpected request");',
    'return {ok:true};};',
    'await import("./installer/config-cli.mjs");'
  ].join("");
  for (const cmd of ["upgrade", "install-token"]) {
    const { stdout } = await promisify(execFile)(process.execPath, [
      "--input-type=module", "-e", script, "cli", cmd, "--config=" + configPath, "--install-dir=" + dir, "--roots=C:/wrong"
    ], { windowsHide: true });
    assert.equal(JSON.parse(stdout).status, "installed");
    assert.doesNotMatch(stdout, /fake-key/);
    assert.deepEqual(JSON.parse(await readFile(configPath)).mcpServers["xiaoye-image"].env, entry.env);
  }
});
