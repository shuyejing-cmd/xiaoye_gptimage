import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { generationRequestSchema, parseGenerationRequest } from "../shared/contracts.mjs";
import { readValidatedReferenceImages } from "./image-file.mjs";
import { MAX_REFERENCE_IMAGES, normalizeReferenceImagePaths } from "./reference-images.mjs";

const BRIDGE_VERSION = "1.2.8";
const fields = generationRequestSchema.shape;
const generationGuide = [
  "小叶图片：生成或编辑一张图。只讨论创意、优化提示词或询价时不生成。",
  "用户明确指定的参数优先；按用途补齐未指定项，不逐项追问。默认 1:1、2k、medium、png。",
  "手机壁纸、竖屏短视频用 size=9:16；横屏视频、电影画面用 16:9；头像、电商主图用 1:1。",
  "明确要求 4K 时设 resolution=4k，不联动比例或质量；仅说“更清晰”不自动升至 4K。",
  "透明底、抠图素材用 background=transparent 和 output_format=png；可编辑矢量图用 output_format=svg。",
  "生成前用 get_balance 核对能力和积分；明确要求与支持范围冲突时先说明，不静默替换。批量先说明规格和预计总积分，再按指定张数逐张生成。",
  "已有 request_id 时用 get_generation 查询；超时或结果不明时不要重提。"
].join("\n");

export function createBridgeServer({ allowedRoots, gatewayClient, version = BRIDGE_VERSION, name = "workbuddy-image-bridge" }) {
  const server = new McpServer({ name, version });
  server.registerTool("generate_image", {
    description: generationGuide,
    inputSchema: {
      prompt: fields.prompt.describe("画面或编辑要求。保留指定文字和各参考图的作用；要求原样使用时不要改写。"),
      reference_image_path: z.string().optional().describe("兼容旧版的单图路径，不与 reference_image_paths 同传。"),
      reference_image_paths: z.array(z.string()).min(1).max(MAX_REFERENCE_IMAGES).optional()
        .describe("按用户顺序提供授权目录内 1–4 张本地图片的绝对路径。PNG/JPEG/WebP，每张最多 4 MiB。"),
      size: fields.size.optional().describe("画面宽高比，不是像素尺寸。未指定用途或比例时默认 1:1。"),
      resolution: fields.resolution.optional().describe("分辨率，默认及 auto 为 2k。只根据用户要求改档。"),
      quality: fields.quality.optional().describe("质量默认 medium。透明 PNG、SVG 和不在 get_balance.ext_sizes 中的比例仅支持 medium。其他档位见 ext_qualities。"),
      background: fields.background.describe("仅透明 PNG 传 transparent，其他场景省略。"),
      output_format: fields.output_format.optional().describe("默认 png；仅要求矢量文件时选 svg。")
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
    description: "按 request_id 查询原任务进度和结果，不创建新任务。仅成功且有 image_url 时交付；失败时说明原因。",
    inputSchema: { request_id: z.string().min(1) }
  }, async ({ request_id: requestId }) => {
    try {
      return { content: [{ type: "text", text: JSON.stringify(await gatewayClient.getGeneration(requestId)) }] };
    } catch (error) {
      return { content: [{ type: "text", text: error instanceof Error ? error.message : "lookup failed" }], isError: true };
    }
  });
  server.registerTool("get_balance", {
    description: "查询连接、可用和冻结积分、当前能力、默认参数与价目表，不扣分。SVG 看 svg_price_table；透明 PNG 或特殊比例看 standard_price_table 和 standard_reference_image_points；普通图看 price_table 和 reference_image_points。",
    inputSchema: {}
  }, async () => {
    try {
      const balance = await gatewayClient.getBalance();
      const available = balance?.available_points ?? balance?.available_credits;
      if (!Number.isSafeInteger(available) || available < 0) throw Error("余额响应无效，暂时无法确认连接。");
      return { content: [{ type: "text", text: JSON.stringify({ ...balance, bridge_version: version }) }] };
    } catch (error) {
      return { content: [{ type: "text", text: error instanceof Error ? error.message : "balance lookup failed" }], isError: true };
    }
  });
  return server;
}
