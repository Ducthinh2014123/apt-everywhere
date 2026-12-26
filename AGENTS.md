# apt-everywhere Project Rules

- **No AI slop:** Write concise, factual commit messages, docs, comments, and UI copy without marketing buzzwords or filler.
- **No unrequested third-party style labels:** Do not label commits, comments, or docs as `<project>-style` or `<project>-inspired` unless explicitly requested by the user.
- **CI & Release hygiene:** `ci-release.yml` bumps the minor release tag (`v0.X.0`) on pushes to `main`. Add `[skip ci]` to commits that only touch web, forum, docs, assets, or sync tooling.
- **Cloudflare Pages Functions:** Use `AbortController` + `setTimeout` instead of `AbortSignal.timeout`. Always parameterize D1 queries with `.prepare(...).bind(...)` and never interpolate user input into SQL.
- **Sandbox builds:** Set `CARGO_HOME=/tmp/cargo-home` when running `cargo test` or `cargo clippy` in sandboxed environments.
