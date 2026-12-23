# apt-everywhere Accounting Bot

`.github/workflows/accounting.yml` implements an automated Pull Request accounting report using `actions/github-script@v7`.

## Triggers

- `pull_request_target` on `opened`, `synchronize`, `reopened`, and `ready_for_review` (supports fork PRs).

## Permissions

- `pull-requests: write`
- `issues: write`
- `checks: read`

## Security

- Never checks out or executes untrusted PR code.
- Reads PR file/line/commit counts and check run statuses exclusively via GitHub REST API (`pulls.get` and `checks.listForRef`).
- Uses the unique marker `<!-- apt-everywhere-accounting-bot -->` to update its own comment in place without colliding with `pr-bot.yml` (`<!-- apt-everywhere-bot -->`).
