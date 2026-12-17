import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { pathToFileURL } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { provision, readProfile } from "../../src/bridge/profile.mjs";
import { buildUniversal } from "../../scripts/build-universal.mjs";

const token = "wb_install_testuser_" + "A".repeat(32);
const key = "wb_live_testuser_" + "B".repeat(32);
async function fixture(t) {
  const home = await mkdtemp(join(tmpdir(), "xiaoye test-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  return { home, entry: join(home, "bridge.mjs"), token };
}

test("setup uses a fixed gateway, protects independent credentials and returns only launch options", async t => {
  const options = await fixture(t);
  await mkdir(join(options.home, ".xiaoye-image", "bin"), {recursive:true, mode:0o755});
  const create = apiKey => provision({ ...options, fetchImpl: async (url, init) => {
    assert.equal(String(url), "https://xiaoyeai.cn/v1/installations/exchange");
    assert.equal(init.redirect, "error");
    assert.deepEqual(JSON.parse(init.body), { installation_token: token });
    return Response.json({ api_key: apiKey, gateway_url: "https://xiaoyeai.cn" });
  } });
  const first = await create(key);
  const second = await create(key.replaceAll("B","C"));
  assert.equal(first.command, process.execPath);
  assert.deepEqual(first.args.slice(0,2), [options.entry, "--profile"]);
  assert.doesNotMatch(JSON.stringify(first), /wb_live_|wb_install_/);
  assert.notEqual(first.args[2], second.args[2]);
  assert.equal(await readProfile(first.args[2], options.home), key);
  await assert.rejects(readProfile("../outside", options.home));
});

test("rejected tokens and unexpected gateways never leave usable credentials", async t => {
  const options = await fixture(t);
  for (const body of [
    Response.json({ error: { code: "installation_token_expired", message: key } }, { status: 410 }),
    Response.json({ api_key: key, gateway_url: "https://other.invalid" })
  ]) {
    await assert.rejects(provision({ ...options, fetchImpl: async () => body }), err => !err.message.includes(key));
  }
  assert.equal((await readdir(options.home, {recursive:true})).filter(f=>f.endsWith(".key")).length, 0);
});

test("the single file starts without npm, Skill or client configuration and lists all tools", async t => {
  const {entry} = await fixture(t);
  await writeFile(entry, await buildUniversal());
  const client = new Client({name:"standalone",version:"1"});
  t.after(() => client.close());
  await client.connect(new StdioClientTransport({
    command:process.execPath, args:[entry], env:{IMAGE_API_KEY:key}, stderr:"pipe"
  }));
  assert.equal(client.getServerVersion().version, "1.2.9");
  assert.deepEqual((await client.listTools()).tools.map(tool=>tool.name).sort(), ["generate_image","get_balance","get_generation"]);
});

test("first install, restart and upgrade verify the same account without exposing secrets or charging", async t => {
  const { home, entry } = await fixture(t);
  const hook = join(home, "test-gateway.mjs");
  const env = { ...process.env, HOME: home, USERPROFILE: home };
  await writeFile(entry, await buildUniversal());
  await writeFile(hook, `
    let checked = false;
    globalThis.fetch = async (url, init) => {
      if (String(url) === "https://xiaoyeai.cn/v1/installations/exchange" &&
          JSON.parse(init.body).installation_token === "${token}" && init.redirect === "error")
        return Response.json({api_key:"${key}",gateway_url:"https://xiaoyeai.cn"});
      if (String(url) === "https://xiaoyeai.cn/v1/account/balance" &&
          init.headers.Authorization === "Bearer ${key}") {
        if (checked) return new Response("");
        checked = true;
        return Response.json({available_points:23});
      }
      throw Error("unexpected endpoint");
    };
  `);
  const preload = ["--import", pathToFileURL(hook).href];
  const setup = promisify(execFile)(process.execPath, [...preload, entry, "setup"], {env,timeout:15000});
  setup.child.stdin.end(token + "\n");
  const {stdout,stderr} = await setup;
  assert.doesNotMatch(stdout+stderr,/wb_install_|wb_live_/);
  const registration = JSON.parse(stdout);
  assert.deepEqual(await readdir(join(home, ".xiaoye-credentials")), [registration.args[2] + ".key"]);
  for (const args of [registration.args, [entry]]) {
    const client = new Client({name:"standalone",version:"1"});
    try {
      await client.connect(new StdioClientTransport({command:registration.command,args:[...preload, ...args],
        env:{ ...env, IMAGE_API_KEY:args.length === 1 ? key : "unrelated" },stderr:"pipe"}));
      const balance = await client.callTool({name:"get_balance",arguments:{}});
      assert.deepEqual(JSON.parse(balance.content[0].text),{available_points:23,bridge_version:"1.2.9"});
      const empty = await client.callTool({name:"get_balance",arguments:{}});
      assert.equal(empty.isError, true, "an empty 200 response must not confirm installation");
    } finally { await client.close(); }
  }
});
