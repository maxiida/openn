# Developing Openn

Openn is based on [Clash Verge Rev](https://github.com/clash-verge-rev/clash-verge-rev) from its `2.5.5` development line at commit `ac2eb6d1`.

The privileged service lives in `service/` and is based on
[clash-verge-service-ipc](https://github.com/clash-verge-rev/clash-verge-service-ipc).
The app builds it directly from this checkout.

## Development

```bash
pnpm i
pnpm prebuild
pnpm dev
```

## Versioning and releases

Versions follow SemVer, starting over from `0.1.0` (independent of upstream's numbering):

- `0.x.y-alpha.N` — friends-and-family testing
- `0.x.y-beta.N` — wider closed testing
- `1.0.0` — first public release

To release:

1. Move the `Changelog.md` entries under a heading for the new version.
2. `pnpm release-version <version>` and commit.
3. `git tag v<version> && git push origin dev v<version>`

The tag builds the macOS (Apple Silicon) app in GitHub Actions and attaches it, with signed
updater artifacts, to a draft release. Review the draft and publish it.

Upstream fixes are brought in by cherry-picking from the `upstream` remote.
