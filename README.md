# 密钥随行 · FunOTP

[产品主页](https://farfarfun.github.io/packages/utools-funotp/) · 原名「两步验证」

uTools 两步验证码插件 — 本地管理多个 TOTP 账号，离线生成 Google Authenticator 兼容的动态验证码。

<p align="center"><img src="https://farfarfun.com/brand/png/icon/funotp-256.png" alt="FunOTP" width="160" height="160"></p>

## UPXS 安装与发布

从 [最新正式版](https://github.com/farfarfun-utools/utools-funotp/releases/latest) 下载 `.upxs` 文件并导入 uTools。也可在成功的 CI 中下载 `utools-funotp-upxs` 附件。打包链路已由用户在 FunCalc 上验证；本插件的实机安装与功能仍需分别确认。

项目根目录 [`identity.json`](identity.json) 明文维护官方项目 ID `zwrjnuoi`。`mid`、`uid`、`cellphone` 由 `farfarfun-utools` 组织的 `UTOOLS_MID`、`UTOOLS_UID`、`UTOOLS_CELLPHONE` Secrets 注入，不写入公开配置。CI 和 Release 统一调用固定版本的 [utools-devtools](https://github.com/farfarfun-action/utools-devtools)，生成 `.upxs` 与 `SHA256SUMS`，PR 不执行身份打包。

## AI / MCP 工具

`list_otp_accounts` 按名称或服务商筛选未删除账号，只返回 ID、服务商与账号名，最多 50 条；不会返回密钥、验证码、备注或备份。账号标签会交给调用方，第三方 Agent 需由用户开启 uTools MCP 服务。需 uTools 8 的工具能力。

## 特性

- **本地计算**：验证码由本机按 RFC 4226 / RFC 6238 计算，插件自身不请求任何第三方服务（WebDav 备份除外，需你手动配置）。
- **标准兼容**：TOTP 与 HOTP，SHA1 / SHA256 / SHA512，4–10 位验证码，自定义周期，另支持 Steam 令牌。
- **多种添加方式**：截屏扫码、图片扫码、剪贴板扫码、粘贴 `otpauth://` 链接、手动输入。
- **批量导入**：支持每行一条 `otpauth://` 的文本文件，以及 Google Authenticator「导出账号」生成的 `otpauth-migration://` 迁移二维码。
- **uTools 集成**：主输入框直接搜索账号并回车复制验证码；可为常用账号注册独立关键字；复制后自动退出插件，随手粘贴。
- **备份**：当前源码支持为本地和 WebDAV 的 JSON 备份设置密码，也可以导出 `otpauth://` 链接给其他验证器。
- **界面**：浅色 / 深色 / 跟随系统，分组管理，倒计时圆环。开启末尾提示后，TOTP 最后 5 秒可点「刷新后复制」。再次点击、按 Esc、切换账号、搜索或离开插件会取消等待。单击卡片仍复制当前码，HOTP 不受影响。
- **键盘操作**：点一下插件界面把焦点交给它之后，方向键选中卡片、`Home` / `End` 跳到首尾、回车复制、`Esc` 取消选中。（在 uTools 的搜索框里打字时按键不会传进插件，想搜完直接回车复制请用主输入框搜索。）

## 截图

| | |
| --- | --- |
| <img src="docs/screenshots/home.png" alt="账号列表"> | <img src="docs/screenshots/add.png" alt="添加账号"> |
| 顶部是分组，卡片上是验证码和倒计时圆环，点一下就复制 | 截屏 / 图片 / 剪贴板三种扫码，也可以粘贴链接或手动填 |
| <img src="docs/screenshots/settings.png" alt="设置"> | <img src="docs/screenshots/dark.png" alt="深色主题"> |
| 每行卡片数、分组显示、默认打码、复制后是否退出插件 | 深色主题；最后 5 秒可预览下一码，打码时只提示「即将刷新」 |

> 图由 `pnpm screenshots` 生成，账号和密钥都是编的，不对应任何真实账号。

## 开发

```bash
pnpm install
pnpm test          # 单测 + 组件测试，带覆盖率阈值
pnpm test:watch    # 改一行跑一次，不算覆盖率
pnpm typecheck     # vue-tsc，外加 src/lib 那一层的严格模式
pnpm run dev       # 浏览器预览，数据落在 localStorage
pnpm screenshots   # 重新生成 README 里的截图，没装 Chrome 会跳过
sh build.sh        # 校验并产出 utools/dist/
```

上面那些截图是脚本生成的，不是手工截的：`scripts/screenshots.mjs` 起个静态服务器打开
`utools/dist`，按 `plugin.json` 里的窗口尺寸拍。时钟冻在固定时刻、倒计时圆环钉死进度，
所以界面不动的话重跑多少次产出都逐字节相同。打 `v*` 标签时 CI 会自动跑一遍，图真变了
才提交回来（`.github/workflows/screenshots.yml`）。

在 uTools 开发者工具里导入 `utools/plugin.json` 即可调试。输入 `密钥随行`、`FunOTP`、`两步验证` 或 `动态验证码` 打开插件。

### 最小使用示例

将验证码链接粘贴到 uTools 输入框：

```text
otpauth://totp/GitHub:me@example.com?secret=JBSWY3DPEHPK3PXP&issuer=GitHub
```

选择“添加两步验证账号”后，搜索账号并回车即可复制当前验证码。

### `data/` 目录

`data/` 用于放本地调试用的真实 `otpauth://` 链接，**已在 `.gitignore` 中排除，不会提交到仓库**。里面是明文密钥，请勿分享或上传。

## 数据与安全

- 账号存放在 uTools 的数据库（`dbStorage`）里，卸载插件会一并删除，请提前备份。
- **`dbStorage` 属于 uTools 的同步数据库**：如果你在 uTools 里开启了数据同步，明文密钥会随 uTools 账号同步到云端，并下发到你登录的其他设备。只想让密钥留在本机的话，请关闭 uTools 的数据同步功能。
- WebDav 的服务器地址、用户名和密码同样存在 `dbStorage` 里，受上一条约束。
- **加密备份**。在「设置 → 数据」选择本地或 WebDAV 备份，设置至少 12 个字符的密码并再次输入。密码仅用于本次操作，忘记后无法恢复文件。备份使用 Web Crypto 的 PBKDF2-SHA256（60 万次）和 AES-256-GCM，保护范围仅限导出的文件。
- **兼容旧版**。可直接导入旧 JSON。FunOTP v1.0.5、FunMobile v0.1.1 及更早版本只识别明文，向旧版迁移时需选择「改用明文」并确认。明文备份和 `otpauth://` 链接包含完整密钥，拿到的人可以生成验证码。
- WebDAV 仅在手动操作时传输所选备份，请使用可信的 HTTPS 服务器。加密前已上传的明文文件不会自动转换或删除。
- 恢复会在解锁和确认后替换现有账号。密码错误、解密失败或空备份覆盖已有数据时会停止。升级或卸载前请保留一份已验证的可用备份。
- 删除账号前请确认对应网站已关闭两步验证，或已保存好恢复码 —— 密钥删掉无法找回。
- 本地数据读不出来时插件会进入只读模式并提示，绝不会用空数据覆盖已有密钥。

## 结构

```
utools/                uTools 清单、预加载脚本、图标与构建产物
src/lib/base32.ts     Base32 编解码
src/lib/otp.ts        HOTP / TOTP 计算
src/lib/otpauth.ts    otpauth 链接与迁移二维码的解析、生成
src/lib/qr.ts         二维码识别与生成
src/lib/core.ts       账号规范化、校验、迁移
src/lib/state.ts      状态 schema 与加载
src/composables/      界面状态与 uTools 集成
src/components/       Vue 组件
```

---

## 关于 farfarfun-utools

[farfarfun](https://github.com/farfarfun) 的 uTools 插件产品线：本地优先、集成 uTools
主搜索框、统一 Vue 3 + Vite 技术栈。

- 🏠 组织主页：<https://github.com/farfarfun-utools>
- 📧 联系：farfarfun@qq.com

本项目基于 [MIT](LICENSE) 协议开源。
