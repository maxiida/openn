<p align="center">
  <img src="../src-tauri/icons/dock/plain.png" alt="Openn app icon" width="128">
</p>

<h1 align="center">Openn</h1>

<p align="center">Built on <a href="https://github.com/clash-verge-rev/clash-verge-rev">Clash Verge Rev</a> · For Macs with Apple silicon (macOS 11 or later)</p>

<p align="center">
  <a href="https://github.com/maxiida/openn/releases/latest/download/Openn_aarch64.dmg"><picture><source media="(prefers-color-scheme: dark)" srcset="./screenshots/buttons/button-download-en-dark.png"><img src="./screenshots/buttons/button-download-en-light.png" alt="Download Openn for Mac" height="52"></picture></a>&nbsp;&nbsp;
  <a href="https://github.com/maxiida/openn/releases/latest"><picture><source media="(prefers-color-scheme: dark)" srcset="./screenshots/buttons/button-whats-new-en-dark.png"><img src="./screenshots/buttons/button-whats-new-en-light.png" alt="See what’s new in the latest release" height="52"></picture></a>
</p>

<p align="center">
  <a href="https://github.com/maxiida/openn/releases">Releases</a> ·
  <a href="../Changelog.md">Changelog</a> ·
  <a href="https://github.com/maxiida/openn/issues">Report an issue</a> ·
  <a href="../README.md">简体中文</a>
</p>

<p align="center">
  <img src="./screenshots/home.png" alt="A simple, beautifully designed proxy app: the Openn home screen, connected" width="860">
</p>

Power-user apps like Clash Verge can do a lot, but they’re bewildering the first time you open them. Many people never need all those advanced features. They just want to open an app, click Connect, and get on with what they were doing. That’s why I built Openn.

## Getting started

Click **Download for Mac** above, or get `Openn_aarch64.dmg` from [GitHub Releases](https://github.com/maxiida/openn/releases/latest). Open it and drag Openn to your Applications folder.

On your first launch, paste the subscription link from your proxy provider and follow the prompts to grant permission. Openn tests your connections and helps you pick one that responds quickly. After that, use the same button to connect or disconnect. You can close the window and leave Openn running in the background.

> [!IMPORTANT]
> **Does macOS say “Openn is damaged and can’t be opened” or that it can’t verify the developer?** The download isn’t broken. Openn isn’t notarized by Apple yet, so macOS blocks it. System Settings may not let you allow it, so use one command instead:
>
> 1. Drag Openn to your Applications folder.
> 2. Open **Terminal** (press `Command + Space`, type “Terminal” and press Return).
> 3. Paste this command and press Return:
>
>    ```bash
>    xattr -dr com.apple.quarantine /Applications/Openn.app
>    ```
>
> 4. Open Openn again.
>
> If Terminal says `Operation not permitted` or `Permission denied`, add `sudo ` to the start of the command and run it again. Enter your Mac password when asked (nothing appears as you type), then press Return.

## Light, dark, and frosted glass

Openn keeps the screen simple: a connection status, one button and your current server. Light mode is clean and crisp, and dark mode is easy on the eyes at night. Turn on frosted glass to let your desktop show faintly through the window. The theme follows your system by default, and you can change it under **Appearance** in Settings.

| Light | Dark | Frosted glass |
| :---: | :---: | :---: |
| <img src="./screenshots/theme-light.png" alt="Openn home screen in light mode" width="280"> | <img src="./screenshots/theme-dark.png" alt="Openn home screen in dark mode" width="280"> | <img src="./screenshots/theme-glass.jpg" alt="Openn in dark mode with frosted glass, the desktop wallpaper showing through the window" width="280"> |

## Know how you’re connected without opening Openn

Click the menu bar icon to connect, and click it again to disconnect. Right-click it to open the home or servers page. The dot on the menu bar and Dock icons follows your connection: green means it’s working, red means Openn found a problem, and no dot means you’re disconnected. If your server or network drops or comes back, Openn sends a notification, unless its window is already open.

<p align="center">
  <img src="./screenshots/feature-menubar.webp" alt="Openn’s menu bar icon, a connection-lost notification and the three Dock icon states" width="860">
</p>

## Find a connection for Claude or ChatGPT

A connection can work for everyday browsing and still run into region restrictions or extra verification on Claude or ChatGPT. Openn checks the region and risk score of the IP address your traffic goes out through. You can also check several connections at once before deciding which one to use.

<p align="center">
  <img src="./screenshots/feature-ai-check.png" alt="Openn’s AI connection check showing the exit region, network type and purity score" width="860">
</p>

## Routing that does one thing: a separate server for AI (Beta)

For many people, routing comes down to one need: switch servers freely for everyday browsing, but keep the IP address their AI accounts see the same. So there are no rules to write. In Settings, turn on **Separate node for AI** and pick a server.

- Claude, ChatGPT and Gemini, including their desktop apps and APIs, always use that server
- Some of the sign-in, payment and bot-check pages they rely on use it too, including Google sign-in and Stripe
- Everything else uses your main server, and switching it leaves the AI server unchanged
- If the AI server stops responding, Openn prompts you to pick another. If it disappears from your subscription, AI traffic uses your main server for the time being

<p align="center">
  <img src="./screenshots/feature-routing.png" alt="Openn’s routing setting: Claude, ChatGPT and Gemini use a US home broadband server, everything else uses Hong Kong" width="860">
</p>

## Find out why a page won’t load

Is your internet down, has your subscription expired, or has your proxy stopped responding? Open **Network Check** and Openn will test each step from your Mac to the website and suggest what to try next.

<p align="center">
  <img src="./screenshots/feature-checkup.png" alt="Openn’s Network Check: each step from your Mac to the website on the left, broadband versus server speed on the right" width="860">
</p>

If things just feel slow, you can test your internet speed both with and without the proxy to see where the slowdown is.

## How it differs from Clash Verge Rev

| | Openn | Clash Verge Rev |
| :-- | :-- | :-- |
| Built for | People who just want to connect and get on with their day | People who want to tune rules and configs themselves |
| Platforms | Macs with Apple silicon only | Windows, macOS, Linux |
| First run | Paste a subscription link, a server is picked for you | Import a subscription and pick a server yourself |
| Is this connection OK for AI? | Built in, with region and purity score | Not included |
| Keep AI on one connection | One switch in Settings (Beta) | Write the rules yourself |
| Troubleshooting | Built-in Network Check, from your Mac to the website | Not included |
| Rule, script and config editing | Not included | Included |

## About the project

Openn is based on [Clash Verge Rev](https://github.com/clash-verge-rev/clash-verge-rev) and uses Mihomo to handle proxy connections. I redesigned the Mac interface and first-run setup to make connecting, checking your status, and troubleshooting easier. Thanks to the upstream maintainers for making Openn possible.

Your subscription and settings are stored on your Mac. Connection checks, speed tests, and AI checks contact third-party services as described in the [privacy notice](../PRIVACY.md). Openn is licensed under [GPL-3.0](../LICENSE).

## Run from source

The local build needs both the main repository and the background service. See the [development guide](./DEVELOPMENT.md) for setup, build, and release instructions.
