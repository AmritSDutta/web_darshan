# Design

- `extension/manifest.json`: replace `<all_urls>` in `host_permissions` and both `content_scripts[].matches` with the four patterns; add `activeTab` to `permissions`.
- No TypeScript changes. `utils.ts` already enforces the same HTTPS/loopback rule at runtime.
- Docs: `PRIVACY.md`, `README.md`, `extension/privacy.html`, `docs/permissions.mdx`, `docs/security.mdx`, `docs/architecture.mdx`, `docs/chrome-web-store-submission.mdx`.
- Risk: Chrome Web Store re-review of a permission change. Sites on plain HTTP lose automatic tool discovery.
