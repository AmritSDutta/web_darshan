# Feature: Release zip from GitHub Actions

## Acceptance criteria
1. WHEN a tag matching `v*` is pushed THEN `.github/workflows/release.yml` runs.
2. The job fails, and publishes nothing, unless the tag equals `v<manifest version>` and the manifest and `package.json` versions agree.
3. It runs `npm ci`, `npm run typecheck`, `npm test`, then `npm run package`.
4. The zip `dist/webmcp-darshan-v<version>.zip` is attached to the GitHub Release for the tag: uploaded to it if the release already exists (created from the GitHub page), otherwise created with generated notes.
5. The workflow has only `contents: write` permission and uses the built-in token.

## Out of scope
Uploading to the Chrome Web Store, a test workflow for pull requests, signing.
