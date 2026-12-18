# Connect Spyro to the local n8n instance

Spyro can manage n8n through n8n's instance MCP server. n8n still requires its
owner login for the editor. Its current self-hosted version does not support
disabling that login.

## Enable MCP in n8n and get a Spyro token

1. Open `http://localhost:5678` and finish the one-time owner setup.
2. Open **Settings → Instance-level MCP** and enable MCP access.
3. Choose **Connect your client**, then select the **API key** tab. Copy the server URL and full token shown there. This is the MCP token, not a general n8n API key. Spyro currently connects with this bearer-token method.
4. Keep the token private. It grants Spyro the MCP access of that n8n user.

## Connect from Spyro

In Spyro, open **Home → Connectors → n8n workflows**. Paste the MCP address and the API key you created in n8n, then choose **Connect n8n to Spyro**. The default address is:

```text
http://127.0.0.1:5678/mcp-server/http
```

Spyro saves the bearer key in `~/.claude-free/mcp.json` with owner-only permissions, reconnects MCP, and makes n8n tools available to Spyro's agents. When a request involves automation or n8n workflows, Spyro searches for and uses those tools. The n8n owner login remains available for the n8n editor.

## Choose where the workflow runs

The MCP address identifies the n8n instance that executes the workflow. A local
self-hosted n8n can access local files that its operating-system account is
allowed to read, and can connect to cloud services when it has network access
and the required credentials. With Docker, the needed folders must be mounted
into the n8n container and allowed by n8n's file-access settings. A remote or
n8n Cloud instance cannot read files on the Spyro computer directly; use a
cloud storage connector or an explicitly configured bridge for those files.
On n8n Cloud, [Read/Write Files from Disk](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.readwritefile/) is limited to its own `/home/node/` area and that storage is ephemeral. For folder-watch workflows, verify the n8n version and security settings first: [Local File Trigger](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.localfiletrigger/) is self-hosted-only and may be disabled by default.

When a workflow needs both local files and cloud apps, Spyro should prefer the
reachable local n8n instance, configure the cloud app nodes with credentials
stored in n8n, and verify that incoming event triggers can reach that runtime.
If the connected n8n instance is remote, Spyro should explain the local-file
boundary before building instead of implying that the remote workflow can see
the computer's disk.

If Spyro reports HTTP 404, n8n is reachable but its MCP endpoint is disabled.
Enable MCP access in the settings above, then choose **Refresh connection** in Spyro;
the saved token is retained. Authentication failures appear as 401 or 403.

For HTTP 401, enter the complete token from **Connect your client → API key** in Spyro
without a `Bearer ` prefix, then choose **Save key and reconnect**. If n8n only shows
a masked token, rotate it and save the newly displayed value in Spyro.

## Use Spyro to build

Once connected, describe the automation or n8n AI agent you want in Spyro chat.
Spyro can build and validate a draft through n8n MCP tools, then report what it
created, any missing credentials, and how to test it. It leaves workflows and
agents unpublished/inactive until you ask to publish or activate them. The
**Workflows enabled** and **Agents enabled** lists control which existing items
MCP clients can access; **MCP access for new workflows** applies to workflows
created after you turn it on. `Connected clients` may still show zero for Spyro's
API-key connection because n8n only lists OAuth clients there.

The comparison harness also uses n8n's REST API to prepare and inspect runs.
It no longer supplies demo email and password defaults. Set
`N8N_EVAL_EMAIL` and `N8N_EVAL_PASSWORD` to a local n8n account only when you
run that harness.
