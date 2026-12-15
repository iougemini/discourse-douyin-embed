# Douyin Embed · 抖音视频

Discourse 轻量主题组件 v1.0.0。帖子里保存普通 Markdown 链接，浏览器使用抖音官方播放器。停用组件后仍可打开原始链接。无需修改容器或安装 Ruby 插件。

## 安装与第一次发帖

1. 在 Discourse 管理后台打开「外观 → 主题和组件 → 组件 → 安装 → 从设备上传」。不同版本的菜单名称可能略有不同。
2. 上传 `dist/discourse-douyin-embed-1.0.0.zip`。带 `-source` 后缀的是完整开发包，适合下载后解压查看或修改。
3. 将组件关联到正在使用的主题，保存后刷新页面。建议先在测试主题上启用。若有其他组件也处理抖音，请避免同时启用两套播放器。
4. 新建帖子，将下方地址作为单独一段粘贴，前后各空一行。也可点击编辑器的「＋ → 插入抖音视频」，粘贴完整链接或含链接的分享文案。

```text
https://www.douyin.com/video/7719495806708895014
```

弹窗提取第一条支持的抖音链接，并插入下列 Markdown，去掉文案和跟踪参数。富文本编辑器中可能直接显示为带链接的「抖音视频」。

```markdown
[抖音视频](https://www.douyin.com/video/7719495806708895014)
```

支持 `www.douyin.com/video/…`、`www.douyin.com/user/…?modal_id=…`、`www.iesdouyin.com/share/video/…/` 和 `open.douyin.com/player/video?vid=…`。视频 ID 保持为 15 到 22 位数字字符串。暂不支持图文、直播及多次重定向。用户页的 modal_id 无法单凭 URL 判断作品类型，实际能否播放取决于抖音。

普通段落里的行内链接、引用、代码和表格尽量保持原样。分享文案请粘贴到插入弹窗。使用独立段落或弹窗可避免 Discourse 自动生成的链接预览影响布局。播放器延迟加载，底部可刷新或在抖音打开。若出现黑屏，可点刷新重新创建播放器，两次刷新最少间隔 900 毫秒。

## 后台设置

| 设置 | 默认值 | 用途 |
|---|---|---|
| `enabled` | true | 启用组件 |
| `composer_button` | true | 显示编辑器菜单入口 |
| `resolver_url` | 空 | 可选的 HTTPS 短链解析地址，必须以 `/resolve` 结尾 |
| `max_embeds_per_post` | 4 | 每篇最多尝试嵌入 1 至 10 个视频 |
| `desktop_width` | 640 | 桌面最大宽度，可设 280 至 960 像素 |
| `desktop_portrait` | false | 桌面默认 16:9，竖屏建议配合 324 像素宽度 |
| `autoplay` | false | 向抖音请求自动播放，可能被浏览器禁止 |

屏幕宽度不超过 600 像素时使用 324:672 竖屏比例，最大宽度 324 像素。组件使用现代浏览器的原生 dialog。若当前 Discourse 缺少编辑器菜单 API，请直接粘贴长链接。

## 可选的 Cloudflare Worker

只用长链接可以跳过本节。短链接如 `https://v.douyin.com/S9fpY8GI_U4/` 需要单独部署 Worker。未配置时，帖子里的短链接会保留，弹窗会提示改用长链接。

### 控制台部署

1. 解压源码包。在 Cloudflare 的 Workers & Pages 创建一个 Worker，在代码编辑器中用 `worker/worker.js` 的全部内容替换示例代码并部署。
2. 在该 Worker 的设置中添加文本环境变量 `ALLOWED_ORIGINS`，填入真实论坛来源，例如 `https://forum.example.com`。包含协议和非默认端口，末尾不要加斜杠或路径。多个来源用英文逗号分隔。保存并重新部署。
3. 在 Discourse 组件的 `resolver_url` 填入 Worker 的实际域名加 `/resolve`，例如 `https://discourse-douyin-resolver.example.workers.dev/resolve`。建议使用论坛用户能访问的独立 HTTPS 子域名。保存后刷新论坛。
4. 用编辑器「＋」粘贴含短链的分享文案。成功时，帖子保存的是完整链接，读者无需再次解析。直接在正文单独粘贴短链时，每位读者会在浏览器中请求解析，失败时保留原链接。

也可以使用 Wrangler。在 `worker/wrangler.toml` 中把 `ALLOWED_ORIGINS` 的示例值换成论坛来源，进入 `worker` 目录执行 `npx wrangler deploy`。控制台和 Wrangler 任选一种管理变量，避免再次部署时覆盖配置。

### 验证服务

将下面的来源和 Worker 域名换成自己的配置，在 Windows PowerShell 执行。

```powershell
curl.exe -i -H "Origin: https://forum.example.com" "https://discourse-douyin-resolver.example.workers.dev/resolve?code=S9fpY8GI_U4"
```

示例短链有效时，预期得到 `200` 和 `{"id":"7719495806708895014"}`。直接在地址栏打开通常没有 Origin，会得到 `403`。`400` 表示短码参数不正确，`403` 表示论坛来源未匹配，`422` 表示第一跳未识别出视频，`502` 表示上游访问异常。短链接可能过期，抖音的地区和网络策略也可能影响结果。

### 网络与隐私

- 加载官方播放器时，浏览器会连接 `open.douyin.com`。如论坛有自定义 CSP，请确保 `frame-src` 允许 `https://open.douyin.com`，`connect-src` 允许所用 Worker 来源。保留其他现有规则。
- 前端仅在配置了 Worker 时才解析短码。请求含短码和浏览器提供的来源等网络元数据，不传论坛 Cookie、帖子内容或整段分享文案。Worker 仅请求固定的 `v.douyin.com` 地址，读取一次官方跳转，跳转目标不会被继续请求。
- 成功结果在浏览器内存和 Worker 边缘节点各缓存最多一小时，浏览器缓存最多 128 项。Worker 的来源限制适用于浏览器跨域访问，不提供身份认证。公开使用时可按流量设置 Cloudflare 限速和用量提醒。

## 开发与验证

开发依赖只用于本地测试。使用 Node.js 24、npm 和 Python 3.10 或更高版本，在项目根目录运行以下命令。

```sh
npm ci --ignore-scripts
npm test
npm run build
```

测试在模拟 DOM、编辑器接口和 Worker 环境中运行，覆盖链接识别、插入、播放器、刷新、异步清理、缓存、错误回退和样式编译。打包脚本按清单生成两个 ZIP 并逐个校验内容。论坛端仍需在实际主题上检查编辑器菜单、预览、发帖后的播放和手机布局。外部视频是否可观看取决于抖音授权和访问环境。
