# Loki

Investigate logs across services that use different logging formats. For example:

- "Find warnings from the API in staging over the last hour."
- "Follow this request through the API and worker. Where did it fail?"
- "Does the worker send a severity field, or is it missing from the output?"

## Setup

Enable the `loki` and `datasource` tool groups on your Grafana MCP server.
Give the server read access to the relevant Loki datasource. Enable `tempo`
if you also want to follow trace IDs into Tempo.

Routine queries need no local configuration or CLI. For live tails, bulk
exports or use without MCP, see [logcli](references/logcli.md).

## Optional service conventions

Copy the relevant sections of [loki.local.example.md](loki.local.example.md)
to `${XDG_CONFIG_HOME:-$HOME/.config}/pi-clanker/loki.local.md`. This file
lives outside the package so it survives updates. Keep credentials out of it.

Group aliases, environment defaults and field names by service family.
If your existing file describes a single application, give those conventions
a heading that names the application before adding another. Only direct
`logcli` access needs a Loki address and, for multi-tenant deployments, a tenant ID.
