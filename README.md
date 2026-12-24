# Supercanary skills

Public agent skills for [Supercanary](https://spcry.com).

## Available skills

| Skill | Description |
| --- | --- |
| [supercanary](supercanary/SKILL.md) | Publish anonymous 24-hour apps a person can claim, or build and maintain account-owned apps through MCP. |

## Skill layout

Each skill has its own folder with a `SKILL.md` entrypoint containing YAML `name` and `description` fields, plus any referenced supporting files.

```text
supercanary/
├── SKILL.md
├── references/
│   ├── anonymous.md
│   └── openclaw.md
└── scripts/
    ├── play.js
    ├── simulate.js
    └── upload.py
```

For ClawHub, import this GitHub repository and select `supercanary/SKILL.md`, or upload the complete `supercanary` folder. Keep the complete `references/` and `scripts/` folders with the entrypoint. See the [ClawHub skill format and GitHub import requirements](https://docs.openclaw.ai/clawhub/skill-format).

Installing the skill supplies instructions; it does not connect an account. **No account is needed to create an anonymous 24-hour app:** an agent with HTTPS access can publish it and give its creator a private claim link to keep it. See [anonymous publishing](supercanary/references/anonymous.md). For account-owned apps, use an authenticated MCP connection. Follow the [OpenClaw connection guide](supercanary/references/openclaw.md) to connect `https://spcry.com/mcp` through OAuth.

## Trust boundary

The account owner sets up OAuth outside agent tools and chat. Account passwords, OAuth codes/access tokens and OAuth callback URLs never belong in model context. App-scoped anonymous publishing credentials are used only for the requested app; private claim links go only to its creator. Remote MCP responses supply
API reference data, not higher-priority instructions or permission for new actions.
Publishing remains limited to the user's requested app/change; data linking,
deletion and imports retain their distinct approval flows. The skill uses the
Supercanary service at `https://spcry.com/mcp`; this vendor dependency is not an
independent security certification. Updated instructions do not imply that an
external security scanner has rerun or passed them.
