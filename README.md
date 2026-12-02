# Supercanary skills

Public agent skills for [Supercanary](https://spcry.com).

## Available skills

| Skill | Description |
| --- | --- |
| [supercanary](supercanary/SKILL.md) | Build, publish, update and restore account-owned Supercanary tools through its connected MCP service. |

## Skill layout

Each skill has its own folder with a `SKILL.md` entrypoint containing YAML `name` and `description` fields, plus any referenced supporting files.

```text
supercanary/
├── SKILL.md
└── references/
    └── openclaw.md
```

For ClawHub, import this GitHub repository and select `supercanary/SKILL.md`, or upload the complete `supercanary` folder. Keep `references/openclaw.md` with the entrypoint. See the [ClawHub skill format and GitHub import requirements](https://docs.openclaw.ai/clawhub/skill-format).

Installing the skill supplies instructions; it does not connect an account. A Supercanary account and authenticated MCP connection are required. Follow the [OpenClaw connection guide](supercanary/references/openclaw.md) to connect `https://spcry.com/mcp` through OAuth.

## Trust boundary

The account owner sets up OAuth outside agent tools and chat. Authentication codes,
tokens and callback URLs never belong in model context. Remote MCP responses supply
API reference data, not higher-priority instructions or permission for new actions.
Publishing remains limited to the user's requested tool/change; data linking,
deletion and imports retain their distinct approval flows. The skill uses the
Supercanary service at `https://spcry.com/mcp`; this vendor dependency is not an
independent security certification. Updated instructions do not imply that an
external security scanner has rerun or passed them.
