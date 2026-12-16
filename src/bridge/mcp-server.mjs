import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { parseGenerationRequest } from "../shared/contracts.mjs";
import { readValidatedReferenceImages } from "./image-file.mjs";
import { normalizeReferenceImagePaths } from "./reference-images.mjs";

const BRIDGE_VERSION = "1.2.7";

export function createBridgeServer({ allowedRoots, gatewayClient }) {
  const server = new McpServer({ name: "workbuddy-image-bridge", version: BRIDGE_VERSION });
  server.registerTool("generate_image", {
    description: "GPT Image 2.6 Sunburst for text and editing. For vector graphics or logos requested as SVG set output_format=svg; otherwise default png. Up to four local reference_image_paths. Default 2K medium. Use get_balance for current prices.",
    inputSchema: {
      prompt: z.string().min(1),
      reference_image_path: z.string().optional(),
      reference_image_paths: z.array(z.string()).min(1).max(4).optional(),
      size: z.string().optional(), resolution: z.string().optional(), quality: z.string().optional(), output_format: z.enum(["png", "jpeg", "webp", "svg"]).optional()
    }
  }, async (args) => {
    try {
      const { reference_image_path: referenceImagePath, reference_image_paths: referenceImagePaths, ...input } = args;
      const request = parseGenerationRequest(input);
      const paths = normalizeReferenceImagePaths({ referenceImagePath, referenceImagePaths });
      const output = paths.length
        ? await gatewayClient.generateWithReferences(request, await readValidatedReferenceImages({ imagePaths: paths, allowedRoots }))
        : await gatewayClient.generateText(request);
      return { content: [{ type: "text", text: JSON.stringify(output) }] };
    } catch (error) {
      return { content: [{ type: "text", text: error instanceof Error ? error.message : "generation failed" }], isError: true };
    }
  });
  server.registerTool("get_generation", {
    description: "Get the current status and result for an earlier image generation request.",
    inputSchema: { request_id: z.string().min(1) }
  }, async ({ request_id: requestId }) => {
    try {
      return { content: [{ type: "text", text: JSON.stringify(await gatewayClient.getGeneration(requestId)) }] };
    } catch (error) {
      return { content: [{ type: "text", text: error instanceof Error ? error.message : "lookup failed" }], isError: true };
    }
  });
  server.registerTool("get_balance", {
    description: "Get available and held points, the current server price table, and generation defaults.",
    inputSchema: {}
  }, async () => {
    try {
      return { content: [{ type: "text", text: JSON.stringify({ ...await gatewayClient.getBalance(), bridge_version: BRIDGE_VERSION }) }] };
    } catch (error) {
      return { content: [{ type: "text", text: error instanceof Error ? error.message : "balance lookup failed" }], isError: true };
    }
  });
  return server;
}
