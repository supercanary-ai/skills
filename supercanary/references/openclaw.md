# Connect Supercanary in OpenClaw

Use an OpenClaw installation with native `openclaw mcp` commands and a Supercanary account. Installing this skill from ClawHub does not connect the account. Commands below run on the machine hosting OpenClaw. No Supercanary API key, client secret or token copied into a configuration file is required.

## Personal OpenClaw setup

This setup uses one operator's OAuth account. Use it in that person's private agent environment; do not expose their publishing connection to unrelated chat users.

1. Check whether the server is already configured:

   ```sh
   openclaw mcp show supercanary
   ```

   Preserve an existing correct entry and its tool/approval settings. For a new entry:

   ```sh
   openclaw mcp set supercanary '{"url":"https://spcry.com/mcp","transport":"streamable-http","auth":"oauth","oauth":{"scope":"tools:publish"}}'
   ```

2. Start account authorization:

   ```sh
   openclaw mcp login supercanary
   ```

   Open the supplied sign-in URL, sign into the intended Supercanary account and click **Connect**. Finish the browser callback. Credentials remain managed by OpenClaw; never paste tokens or callback URLs into app source, a published skill or a support report.

3. Inspect configuration/authentication status:

   ```sh
   openclaw mcp status --verbose
   ```

   Then ask the agent: **“Use Supercanary to list my tools.”** A successful `list_tools` call proves authenticated access; an empty list is valid for a new account. Before building, call `get_building_instructions` through the connected tools. Status alone does not prove a working connection.

## If it does not connect

- Missing `mcp` commands: check the installed OpenClaw version against its current documentation; do not invent alternative commands or install an unknown bridge.
- Browser on another machine: follow OpenClaw's printed manual callback instructions privately in the initiating terminal. Keep the complete callback local; it contains a single-use authorization code.
- Callback rejected: Supercanary accepts literal HTTP loopback hosts (`127.0.0.1` or `[::1]`). A Gateway using a public HTTPS origin needs its exact `/oauth/mcp/callback` URL approved by the Supercanary operator. Do not disable TLS checks or broaden callback validation. `localhost` is not an accepted Supercanary callback host.
- Authentication succeeded but tools are missing: start a fresh agent session. A long-running Gateway may need its own restart/reload; the CLI's `mcp reload` does not refresh another process. Coordinate a Gateway restart rather than interrupting unrelated work.
- Wrong account or stale authorization: run `openclaw mcp logout supercanary`, then repeat login with the intended account. This disconnects that client's saved credentials.

The connection can publish and edit account-owned tool code. It does not expose saved business records or uploaded file contents through MCP. Sharing data between apps still requires separate, explicit entity-mapping approval.

References: [OpenClaw MCP commands](https://docs.openclaw.ai/cli/mcp/registry), [OAuth and callbacks](https://docs.openclaw.ai/cli/mcp/transports). Checked 2026-12-02; these instructions are documentation-verified, not an end-to-end OpenClaw login certification.
