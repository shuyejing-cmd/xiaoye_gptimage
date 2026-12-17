# 小叶图片 MCP

1.2.9 通用本地 stdio 桥接器。1.2.8 Windows 安装器只用于旧版兼容。

本仓库只负责本地 bridge、安装器和 GitHub Release 分发。商业后端、用户数据、个人 Key、安装码、数据库和服务端密钥不在本仓库中。

## 使用方式

在小叶网站创建个人 Key，把 30 分钟有效的单次安装提示词发给要接入的客户端。按 https://xiaoyeai.cn/mcp/install 的说明校验并注册。仅支持可运行本地 stdio 服务的客户端，不需要 Skill。

首装用 `node <脚本路径> setup` 从标准输入接收安装码，按输出的 `command` 和 `args` 注册。Key 保存在受限的 `~/.xiaoye-credentials/<编号>.key` 文件中。升级只更新启动路径，保留原 `--profile` 或环境变量和授权目录。最后在同一客户端调用 `get_balance` 核对连接和版本。

## Bridge 工具

- `generate_image`：只需画面描述，也可按顺序提供最多四张参考图。客户端可根据工具说明选参，无需安装 Skill。未指定时默认 1:1、2K、medium、PNG。
- 手机壁纸建议 9:16，横屏视频建议 16:9。明确要求 4K 时只改变分辨率。透明底用 `background: "transparent"` 配合 PNG，矢量文件用 `output_format: "svg"`，两者使用 medium。具体支持范围以 `get_balance` 为准。
- `get_generation`：查询异步生成任务。
- `get_balance`：查询积分和本机 `bridge_version`。

## 本地开发

需要 Node.js 22.13 或更高版本。

```powershell
npm ci
npm test
npm run bridge:build
node dist/xiaoye-image-1.2.9.mjs --version
```

兼容原配置时，bridge 读取以下环境变量（网关限定 https://xiaoyeai.cn，图片目录需用户授权，多个目录用分号分隔）：

- `IMAGE_GATEWAY_URL`
- `IMAGE_API_KEY`
- `ALLOWED_IMAGE_ROOTS`

`IMAGE_GATEWAY_TOKEN` 仅用于兼容旧配置。

## Release

`v1.2.9` 标签触发通用版构建、测试和校验，发布 `xiaoye-image-1.2.9.mjs` 和对应 `.sha256` 文件。

推送 `v1.2.8` 标签会触发 GitHub Actions，在 Windows runner 上测试并生成：

- `workbuddy-image-mcp.ps1`
- `workbuddy-image-mcp-1.2.8.json`
- `WorkBuddy-Image-MCP-Setup-1.2.8.exe`

当前 1.2.8 为未签名公开内测版，Windows 可能显示“未知发布者”。正式文件只由 GitHub Actions 构建一次，并将同一批文件原样镜像到腾讯云 COS。
