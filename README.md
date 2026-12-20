# 页匣 · TabNest

iPhone 优先的 Safari 标签页管理原型（iOS 17+）。使用 SwiftUI、Swift App Groups 存储和 Safari Web Extension，不需要后端、账号或第三方运行库。没有 macOS 目标。

## 从订阅源安装（不走 App Store）

在支持 AltStore Classic 软件源格式的侧载工具（如 SideStore）中添加以下地址：

```text
https://raw.githubusercontent.com/DeraDream/tabnest/source/source.json
```

也可以使用 [Release 订阅文件](https://github.com/DeraDream/tabnest/releases/latest/download/source.json) 或 [下载最新 IPA](https://github.com/DeraDream/tabnest/releases/latest/download/TabNest.ipa)。

- IPA 仅含供重签工具读取权限的本地临时签名，不含 Apple 开发者证书或设备描述文件。订阅本身不负责签名，不能用 Safari 直接安装。需使用有效签名并按工具要求续签。
- 安装时**保留所有 App Extensions / 扩展**，不要移除 `TabNestExtension.appex`。尽量保留两个目标的一致 App Groups 权限。安装后到系统设置 → Safari → 扩展中启用页匣，并授权网站。
- 支持识别重签工具写入 `ALTAppGroups` 的带团队后缀的共享组。没有可用的共享组时，主 App 只显示引导，工作区和设置留在 Safari 扩展内。更换签名、切换共享组或删除 App 可能让原数据不可见。

### 发布新版

在 GitHub **Actions → Build and publish IPA → Run workflow** 填写未发布的 `x.y.z`，或推送 `vX.Y.Z` 标签。工作流在 macOS 上运行测试、编译真机 arm64 App 与扩展，发布 `TabNest.ipa`、`SHA256SUMS`、`source.json` 和图标，再快进更新独立的 `source` 分支。源中包含实际版本号、字节数、SHA-256 和固定版本下载链接。不要重复发布相同版本。无需上传 Apple 私钥。

## 用 Xcode 运行

1. 在 Mac 上使用 Xcode 26.2 或更新版本打开 `TabNest.xcodeproj`，选择 **TabNest** scheme。
2. 编辑 `Config.xcconfig`，将 `BASE_BUNDLE_ID` 改成自己的唯一标识，例如 `net.yourname.TabNest`。主 App、扩展和共享容器的标识会依次为 `net.yourname.TabNest`、`net.yourname.TabNest.Extension` 和 `group.net.yourname.TabNest`。
3. 在 **TabNest** 和 **TabNestExtension** 两个 target 的 **Signing & Capabilities** 选择同一开发团队。确保团队支持 App Groups、已注册共享组，且两份签名配置均包含上一步的同一 App Group。`Shared/TabNest.entitlements` 和两个 Info.plist 均使用 `SHARED_GROUP`，不要只改一端。
4. 选择 iPhone 运行。打开页匣，进入“设置”，选择 **弹窗** 或 **独立页面**，可设置悬浮按钮的显示、贴边方向。
5. 系统设置 → Safari（较新版本在“App → Safari”）→ 扩展 → 页匣，启用并授权测试网站。先用普通浏览窗口，不要开启无痕访问。回到 Safari 刷新网页；已有网页不会自动补注入脚本。

若出现“共享容器不可用”，检查签名中的 `com.apple.security.application-groups` 与两个 Info.plist 的 `SharedGroup` 是否同时解析为同一实际组名。Safari 将 `sendNativeMessage` 路由到捆绑的扩展处理器，不需要安装额外的 Native Messaging Host。

## 如何使用

- **启用页匣**：轻点引导页的设置按钮。iOS 26.2+ 使用 SafariServices 直达已安装扩展的详情，并在返回 App 时查询启用状态。旧版 iOS 尝试打开 Safari 设置，若仅打开系统或页匣设置，请返回设置首页并按按钮下的路径操作。是否允许访问某个网站仍需单独确认。

- **外观**：主 App 和扩展设置提供「跟随系统 / 日间 / 暗黑」，默认跟随系统。扩展可预览后保存，取消会恢复原外观。悬浮按钮、重复提醒、弹窗与独立页使用同一套淡蓝主题，不修改网站配色。没有共享容器时请在扩展内设置。
- **弹窗**：悬浮入口预先读取面板样式，轻点后先展开底部面板，再读取标签和工作区。遇到后台休眠或通信超时，读取操作会自动重试一次；创建、保存、切换和关闭不会自动重发。加载时可拖动或收起。按住顶部横条上下拖动调节高度，轻点横条切换中等高度和接近全屏；点遮罩或右上角 × 收起。当前网页再次打开面板时沿用所选高度，刷新后重置。Safari 扩展菜单使用紧凑的系统弹窗，高度由 Safari 控制。面板不需要嵌入 iframe。加载失败时可以重试或收起，不会自动切换标签。网页内面板使用封闭的 Shadow DOM，但网页仍可能在捕获阶段监听按键。输入敏感搜索词或工作区名称时，建议使用扩展菜单弹窗或独立管理页。
- **独立页面**：后台直接打开或复用触发窗口中的管理标签页，不通过系统弹窗跳转。弹窗右上的展开按钮可临时切换到管理页；查询、选择和滚动位置通过一次性内存令牌传递，后台被系统回收或超时后可能丢失。设置也可在扩展右上角的调节按钮中修改。
- **悬浮入口**：上下拖动调整当前网页中的位置，长按后点“在此网站隐藏页匣”。在 App 的设置中恢复。系统页面和未授权网站没有该按钮，仍可尝试 Safari 扩展菜单。
- **重复标签页**：授权网页加载后首次显示时检查当前窗口，默认按完整网址匹配，底部提醒 5 秒。可直接“切换并关闭当前页”，或点“•••”仅切换、保留两页或排除此网站。点 × 或超时不会操作标签；当前页已固定时只提供切换。返回同一网页不会重复提醒，单页应用在同一文档内改变网址不会触发新检查。
- **重复页设置**：在主 App 设置或管理界面右上角的调节按钮中，选择“提醒 / 自动切换 / 不处理”。自动切换始终保留两个标签页；提醒时长可选 3、5、10 秒或手动关闭。排除按完整主机名生效，可从设置恢复，和隐藏悬浮按钮相互独立。
- **匹配规则**：自动检测和手动筛选共用完整网址、忽略锚点或忽略常见追踪参数三选一。后者仅移除 `utm_*`、`fbclid`、`gclid`、`msclkid`，保留锚点和其余查询参数。不修改实际网址和工作区数据，关闭自动检测或排除网站不影响手动筛选。
- **管理**：列出 Safari 返回的当前窗口中明确标记为非无痕、具有可读 HTTP(S) 网址且无内嵌凭据的标签。点搜索框右侧的数量查看本次统计范围和缺少网址的项数；筛选时显示“匹配项 / 可管理项”。可搜索、筛选重复页、按标题或域名排序。点标签切换，点“选择”批量保存或关闭。全选只影响当前筛选结果，已选数量包含被后续搜索隐藏的项目。
- **关闭重复项**：有重复页时，搜索栏下方显示重复组数和可关闭页数。轻点“重复项”按组查看，点“关闭重复项”先核对保留和关闭清单，确认后才执行。只处理当前窗口中的搜索结果；每组保留所有当前页和固定页，如果都没有则保留 Safari 返回顺序中的第一页，不受列表排序影响。每次关闭前重新核对保留页及目标页，保留页丢失、网址变化或目标页变为当前页或固定页时跳过。
- **安全关闭**：保存成功才显示是否关闭原页，不默认关闭。关闭前逐个重新核对标签 ID、窗口和网址，跳过固定页和已变化页面。Safari 没有提供原子性的“核对并关闭”操作，未提交的表单仍有丢失风险。
- **工作区与暂存**：保存标题、完整网址和顺序，不保存网页正文、表单或浏览进度。同一工作区内按完整网址去重。在 Safari 页匣的「工作区」可点「暂存全部」或「暂存其他标签」（有可识别的当前网页时），自动按时间新建工作区，保存成功后才询问是否关闭原页。旧工作区继续可用，新保存的记录显示保存时间。
- **恢复**：扩展可单独或批量重新打开。批量打开整个工作区时可勾选全部打开成功后移除记录，默认保留。部分恢复、创建标签失败或工作区内容已变时不会移除。Safari 接受创建标签请求不保证网络加载成功。点工作区内的「提醒」设置时间，到期在管理界面内提示，未打开时下次进入提醒，不发送 iOS 系统通知。主 App 可单独打开网页、重命名和删除工作区或移除单页。
- **备份**：扩展「工作区 → 备份」可复制备份 JSON，建议在独立管理页下载文件。导入可选文件或粘贴 JSON（5 MB 以内），相同记录跳过，同名不同内容自动改名，不覆盖已有记录、偏好或提醒。明文备份含完整网址，请妥善保管。

这不是 Safari 原生标签页组同步；不保证跨标签组、配置文件或设备可见。网址的查询参数可能包含隐私信息。工作区以 JSON 存在本机的 App Group 中，不上传到服务端，不主动加载第三方站点图标。未实现云同步或自定义加密。

## 目录

- `App/`：SwiftUI 工作区、设置和引导。
- `Shared/Library.swift`：Swift 命令、数据校验、跨进程文件锁和原子写入。
- `Extension/SafariWebExtensionHandler.swift`：Safari 原生消息处理器。
- `Extension/Resources/`：Safari 必需的 HTML/CSS/JavaScript。`background.js` 负责入口选择、标签页操作和原生消息；`content.js` 提供悬浮按钮和隔离的面板；`manager.js` 与 `tabs.js` 复用弹窗及页面的交互逻辑。

## 测试和边界

```sh
# Swift 5.9+、Node.js 20+，无需 iOS SDK 的逻辑和语法检查
bash Tests/run.sh

# 可选：安装 Playwright 到本地，运行模拟扩展 API 的浏览器交互测试
npm install --no-save --package-lock=false playwright
npx playwright install chromium webkit
node Tests/smoke.cjs
BROWSER=webkit node Tests/smoke.cjs

# 在安装了 iOS SDK 的 Mac 上构建模拟器版本
xcodebuild -project TabNest.xcodeproj -scheme TabNest -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO build
```

Linux 测试不会对 SwiftUI、SafariServices 或签名进行 iOS SDK 类型检查。`Tests/smoke.cjs` 使用模拟数据模拟标签页和原生消息，不是 Safari 真机测试。

真机验收优先检查：

- 在主 App 和扩展分别更改默认模式，验证两个入口；独立模式不应出现“正在连接”的系统弹窗。反复打开不额外创建管理页，展开时保留选择。
- Safari 在后台停留一段时间再返回，连点悬浮按钮，确认只展开一个面板，读取时可关闭；检查深色系统下强制日间、浅色系统下强制暗黑以及切回跟随系统。
- 验证 Safari 网站授权范围、禁止嵌入 iframe 的网站、点击不触发原网页操作、拖动与长按、加载失败重试、横竖屏和键盘遮挡。
- 在网页面板上下拖动顶部横条、轻点切换高度，确认列表可滚动且不会误收起。用多组重复网址测试搜索后批量去重、取消确认、保留固定和当前标签、保留页跳转后跳过关闭。
- 在同一窗口重复打开网页，验证提醒超时、“•••”操作、网站排除与恢复、自动切换不来回跳转。切换并关闭时若原页已失效，应保留当前页。不同窗口不应互相提醒。
- 从 Safari 保存后回主 App 查看；杀掉两个进程并再次打开，确认数据未丢失。
- 多标签组、配置文件、无痕和固定标签的可见性；保存失败不出现关闭询问，网址已变化的标签不关闭。
