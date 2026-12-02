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
