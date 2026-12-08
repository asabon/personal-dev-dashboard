---
test: npm test
lint: npm run build
typecheck: npm run typecheck
code:
  - src/**/*
  - docs/dev/**/*
wt_cmd: pwsh -File C:\Users\asabo\.gemini\config\skills\agent-worktree\scripts\wt.ps1
issue_create: gh issue create
issue_view: gh issue view
pr_view: gh pr view
base_branch: main
---

# Project Bindings (personal-dev-dashboard)

Repository-specific bindings for `agent-devflow`.
