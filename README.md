<p align="center">
  <img src="./src-tauri/icons/dock/plain.png" alt="Openn 图标" width="128">
</p>

<h1 align="center">Openn</h1>

<p align="center">基于 <a href="https://github.com/clash-verge-rev/clash-verge-rev">Clash Verge Rev</a> 改造 · 适用于 Apple 芯片的 Mac（macOS 11 及以上）</p>

<p align="center">
  <a href="https://github.com/maxiida/openn/releases/latest/download/Openn_aarch64.dmg"><picture><source media="(prefers-color-scheme: dark)" srcset="./docs/screenshots/buttons/button-download-zh-dark.png"><img src="./docs/screenshots/buttons/button-download-zh-light.png" alt="下载 Openn Mac 版" height="52"></picture></a>&nbsp;&nbsp;
  <a href="https://github.com/maxiida/openn/releases/latest"><picture><source media="(prefers-color-scheme: dark)" srcset="./docs/screenshots/buttons/button-whats-new-zh-dark.png"><img src="./docs/screenshots/buttons/button-whats-new-zh-light.png" alt="查看最新版本的更新内容" height="52"></picture></a>
</p>

<p align="center">
  <a href="https://github.com/maxiida/openn/releases">版本发布</a> ·
  <a href="./Changelog.md">更新记录</a> ·
  <a href="https://github.com/maxiida/openn/issues">问题反馈</a> ·
  <a href="./docs/README_en.md">English</a>
</p>

<p align="center">
  <img src="./docs/screenshots/home.png" alt="简单好看的 Mac 代理软件：Openn 首页，已连接" width="860">
</p>

像 Clash Verge 这样的专业软件，功能很全，但新手第一次打开往往一脸懵。其实很多人根本用不上那么多复杂的专业功能，只是想打开软件，点一下连接，然后继续做自己的事。Openn 就是按这个想法做的代理软件。

## 开始使用

点上面的「下载 Mac 版」按钮，或者到 [GitHub Releases](https://github.com/maxiida/openn/releases/latest) 下载 `Openn_aarch64.dmg`。打开后把 Openn 拖进「应用程序」文件夹。

第一次打开 Openn，粘贴代理服务商给你的订阅链接，按提示完成一次授权。Openn 会测试线路，帮你选一个响应快的节点。之后，连接和断开都用首页的同一个按钮。关掉窗口，Openn 也会继续在后台运行。

> [!IMPORTANT]
> **打开时提示「Openn 已损坏，无法打开」或「无法验证开发者」？** 安装包没有坏。Openn 暂时没有经过 Apple 公证，所以会被 macOS 拦下。在「系统设置」里可能放行不了，需要用一条命令解决：
>
> 1. 先把 Openn 拖进「应用程序」文件夹。
> 2. 打开「终端」（按 `Command + 空格`，输入「终端」后回车）。
> 3. 把下面的命令粘贴到终端里，按回车：
>
>    ```bash
>    xattr -dr com.apple.quarantine /Applications/Openn.app
>    ```
>
> 4. 重新打开 Openn。
>
> 如果终端提示 `Operation not permitted` 或 `Permission denied`，在命令最前面加上 `sudo ` 再运行一次，按提示输入开机密码（输入时屏幕上不会显示字符），然后回车。

## 浅色、深色，还有毛玻璃

Openn 的界面很克制：一个连接状态、一个按钮、一个当前节点。浅色模式干净清爽，深色模式晚上看着不刺眼。再打开毛玻璃效果，窗口背后会隐约透出桌面。主题默认跟随系统，也可以在设置的「外观」里手动切换。

| 浅色 | 深色 | 毛玻璃 |
| :---: | :---: | :---: |
| <img src="./docs/screenshots/theme-light.png" alt="Openn 浅色模式首页" width="280"> | <img src="./docs/screenshots/theme-dark.png" alt="Openn 深色模式首页" width="280"> | <img src="./docs/screenshots/theme-glass.jpg" alt="Openn 深色模式开启毛玻璃效果，窗口背后透出桌面壁纸" width="280"> |

## 不用打开 Openn，也知道连得怎么样

点一下菜单栏图标就能连接，再点一下断开；右键可以打开主页或节点页。菜单栏和 Dock 图标上的小点会跟着连接状态变：绿点是正常，红点是检测到问题，没有点是未连接。节点或网络断了、恢复了，Openn 会发系统通知告诉你；窗口开着时不打扰。

<p align="center">
  <img src="./docs/screenshots/feature-menubar.webp" alt="Openn 的菜单栏图标、断线通知和 Dock 图标的三种状态" width="860">
</p>

## 用 Claude 或 ChatGPT 前，先看看线路合不合适

有的线路平时浏览网页没问题，用 Claude 或 ChatGPT 时却可能遇到地区限制或额外验证。Openn 会检查节点出口 IP 的地区和风险评分，帮你判断这条线路是否适合使用这些服务。你也可以在节点列表里一次检查多条线路，再决定换哪一条。

<p align="center">
  <img src="./docs/screenshots/feature-ai-check.png" alt="Openn 的 AI 线路检测：显示节点出口地区、网络类型和纯净度评分" width="860">
</p>

## 分流只做一件事：AI 单独用一个节点（Beta）

很多人需要分流，其实只是为了一件事：平时换节点随便换，用 AI 的 IP 最好固定不变。所以 Openn 不用你写规则，在设置里打开「AI 单独用一个节点」，选一个节点就行。

- Claude、ChatGPT 和 Gemini（包括桌面应用和 API）固定走这个节点
- 它们用到的部分登录、付款和人机验证页面也走这个节点（包括 Google 账号登录和 Stripe）
- 其他网站照常走主节点，换主节点时 AI 节点不变
- AI 节点连不上时，Openn 会提醒你换一个；如果它从订阅里消失了，AI 会暂时走主节点

<p align="center">
  <img src="./docs/screenshots/feature-routing.png" alt="Openn 的分流设置：Claude、ChatGPT、Gemini 走美国家宽节点，其他网站走香港节点" width="860">
</p>

## 网慢、网页打不开，自己也能查

是家里的网断了、订阅过期了，还是节点没响应？打开「网络检测」，Openn 会从电脑一路查到网站，并提示你接下来可以怎么做。

<p align="center">
  <img src="./docs/screenshots/feature-checkup.png" alt="Openn 网络检测：左边是从电脑到网站的每一段检测结果，右边是宽带和经过节点的测速对比" width="860">
</p>

如果只是觉得慢，也可以分别测宽带本身的速度和经过代理后的速度，看看差在哪儿。

## 和 Clash Verge Rev 有什么不同

| | Openn | Clash Verge Rev |
| :-- | :-- | :-- |
| 适合谁 | 只想打开、连接、继续做事的人 | 想自己调规则和配置的人 |
| 平台 | 仅 Apple 芯片的 Mac | Windows、macOS、Linux |
| 首次使用 | 粘贴订阅链接，自动选节点 | 自己导入订阅、选节点 |
| 判断线路能不能用 AI | 内置，显示地区和纯净度评分 | 没有 |
| AI 固定走一条线路 | 设置里一个开关（Beta） | 自己写规则 |
| 排查网络问题 | 内置「网络检测」，从电脑查到网站 | 没有 |
| 规则、脚本、配置文件编辑 | 没有 | 有 |

## 关于这个项目

Openn 基于 [Clash Verge Rev](https://github.com/clash-verge-rev/clash-verge-rev) 开发，沿用 Mihomo 内核处理代理连接。我在这个基础上重新设计了 Mac 界面和首次使用流程，让连接、看状态和排查网络问题都更容易上手。感谢上游项目维护者。

你的订阅和设置保存在自己的 Mac 上。连接检测、测速和 AI 检测会访问对应的第三方服务，详情见[隐私说明](./PRIVACY.md)。项目采用 [GPL-3.0 许可证](./LICENSE)。

## 从源码运行

本地构建需要主仓库和后台组件的源码。安装依赖、运行和发版步骤见[开发文档](./docs/DEVELOPMENT.md)。
