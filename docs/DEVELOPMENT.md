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

Work lands on `dev`. `main` only moves at a release, so it always holds the last released
version.

To release:

1. Move the `Changelog.md` entries under a heading for the new version.
2. `pnpm release-version <version>` and commit on `dev`. It also points the READMEs' download
   links at the new version's dmg.
3. `git checkout main && git merge --ff-only dev && git checkout dev`
4. `git tag v<version> && git push origin v<version>`

The tag builds the macOS (Apple Silicon) app in GitHub Actions and attaches it, with signed
updater artifacts, to a draft release: the dmg twice, once named with the version and once
without for older links. Write the release notes, run `pnpm privacy:check text <file>` on them,
and publish the draft, then `git push origin dev main`.
Pushing the branches last keeps the README's download link from pointing at a draft.

Upstream fixes are brought in by cherry-picking from the `upstream` remote.
