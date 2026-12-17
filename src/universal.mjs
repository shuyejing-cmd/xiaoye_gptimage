import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createBridgeServer } from "./bridge/mcp-server.mjs";
import { createGatewayClient } from "./bridge/gateway-client.mjs";
import { expandEnvironmentTokens } from "./bridge/environment-paths.mjs";
import { provision, readProfile, safeFailure, GATEWAY } from "./bridge/profile.mjs";
import { VERSION } from "./bridge/universal-version.mjs";

async function readCode() {
  if (process.stdin.isTTY) {
    process.stderr.write("请粘贴一次性安装码并回车（不回显）：");
    const silent = new Writable({ write(_chunk, _encoding, done) { done(); } });
    const reader = createInterface({ input: process.stdin, output: silent, terminal: true, historySize: 0 });
    try { return await reader.question(""); }
    finally { reader.close(); process.stderr.write("\n"); }
  }
  let input = "";
  for await (const chunk of process.stdin.setEncoding("utf8")) {
    input += chunk;
    if (input.length > 128) throw Error("invalid_installation_token");
  }
  return input;
}

async function main(args) {
  const [major, minor] = process.versions.node.split(".").map(Number);
  if (major < 22 || (major === 22 && minor < 13)) throw Error("unsupported_node");
  if (args.length === 1 && args[0] === "--version") return console.log(VERSION);
  if (args.length === 1 && args[0] === "setup") {
    const input = await readCode();
    const entry = fileURLToPath(import.meta.url);
    const registration = await provision({ token: input.trim(), entry });
    return console.log(JSON.stringify(registration));
  }
  const profileMode = args.length === 2 && args[0] === "--profile";
  if (!profileMode && args.length) throw Error("invalid_arguments");
  // Legacy installations keep their configured credentials. Never send a profile to a custom origin.
  const apiKey = profileMode ? await readProfile(args[1]) : process.env.IMAGE_API_KEY || process.env.IMAGE_GATEWAY_TOKEN;
  if (!apiKey || (!profileMode && process.env.IMAGE_GATEWAY_URL &&
      process.env.IMAGE_GATEWAY_URL.replace(/\/+$/, "") !== GATEWAY)) throw Error("invalid_profile");
  const allowedRoots = (process.env.ALLOWED_IMAGE_ROOTS || "").split(";").map(root => expandEnvironmentTokens(root)).filter(Boolean);
  const gatewayClient = createGatewayClient({ baseUrl: GATEWAY, apiKey });
  await createBridgeServer({ allowedRoots, gatewayClient, version: VERSION, name: "xiaoye-image" })
    .connect(new StdioServerTransport());
}

main(process.argv.slice(2)).catch(error => {
  console.error(safeFailure(error));
  process.exitCode = 1;
});
