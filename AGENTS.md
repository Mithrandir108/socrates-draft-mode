# AGENTS.md

Same rules as CLAUDE.md, in the open agents.md format for any coding agent. Edit both files together.

## Documentation
- Before writing or changing any call to the Claude API, the Agent SDK or MCP, check the current page through the `claude-platform-docs` or `claude-code-docs` MCP server (see `.mcp.json`). Cite the URL in the PR description.
- Training knowledge of Anthropic APIs may be out of date: parameter names, beta headers and model IDs come from the docs, not from memory.

## Working rules
- One milestone = one branch = one PR. Never merge without Florian's OK in the chat.
- API keys and secrets: never in the repo or in chat. Florian sets them in Netlify or GitHub.
- Destructive commands (delete files, force push, reset, database migration): stop and ask Florian first.
