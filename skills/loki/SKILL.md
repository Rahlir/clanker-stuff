---
name: loki
description: Investigate application logs in Loki via Grafana MCP or logcli. Use when searching logs, finding or counting errors, tracing requests across services, diagnosing missing logs or fields, tailing a service, or exporting logs.
---

# Investigate Loki logs

## Choose the target

Use Grafana MCP's native Loki tools by default. Follow the instance's environment
rules. Query production only when the user explicitly asks for it.

If `${XDG_CONFIG_HOME:-$HOME/.config}/pi-clanker/loki.local.md` exists, use its
service aliases, defaults and field conventions as hints for the named services.
Otherwise discover them in Loki. Services on the same instance can use different
labels for the same environment.

For live tails, bulk exports or installations without Loki MCP tools, use
[logcli](references/logcli.md). Never switch clients to bypass a rejected query.

## Locate the field before filtering

For a familiar service, start with its known conventions. For an unfamiliar
stream, inspect a few entries with `format="full"` and no pipeline stages.
Label discovery lists indexed labels. It won't tell you which fields are in
structured metadata or the body.

| Where the field appears in the sample | LogQL selector or pipeline stage |
|---|---|
| `labels.service_name` | `{service_name="api"}` |
| `structuredMetadata.severity_text` | `\| severity_text="ERROR"` |
| `line` contains JSON | `\| json \| level="error"` |
| `line` contains logfmt | `\| logfmt \| level="error"` |
| `line` contains plain text | `\|= "connection refused"` |

One entry can combine these. Parse the body only for fields it contains.
For OTLP logs, check structured metadata even when the message is plain text.

## Investigate

- For errors, check the severity field and its spelling and case in each service.
- For traces, match the exact ID where it lives. For example, use
  `| trace_id="<id>"` for metadata. A text search only sees the body.
  A request ID can lead to a trace ID. Use the trace ID for Tempo.
- For unexpected empty results, retry the selector alone in the same window.
  If it returns logs, add stages back one at a time and check `__error__`
  after parsing. Otherwise verify the datasource, environment, labels and
  time range before suspecting an ingestion problem.
- Before reporting a missing field, check it in Loki across the relevant window.
  For example, append `| severity_text!=""` to a selector known to return logs.
  A missing key in a sample alone doesn't establish that the service omitted it.

## Report

Lead with the finding. Include the environment, time window, relevant LogQL
and any limits on the conclusion. Quote only the excerpts needed as evidence.
