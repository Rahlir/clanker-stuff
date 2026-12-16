# Direct Loki access with logcli

## Connection

Check `command -v logcli`. If missing, point the user to the
[installation instructions](https://grafana.com/docs/loki/latest/query/logcli/).
Don't install it unless asked.

Use the selected environment's Loki address and tenant ID from the local
configuration or `LOKI_ADDR` and `LOKI_ORG_ID`. Ask for missing connection
details. Omit `--org-id` for single-tenant Loki or when the environment supplies it.

Let logcli read credentials from `LOKI_USERNAME` and `LOKI_PASSWORD`,
`LOKI_BEARER_TOKEN` or `LOKI_BEARER_TOKEN_FILE`. Never print secrets, put them
in commands or save them in local configuration. On 401 or 403, ask the user
to check credentials and tenant access.

## Inspect or export entries

By default, logcli removes labels shared by all results from each entry, even
in JSONL. With a single result, every label can disappear. Use
`--include-common-labels` for inspection and exports. The JSONL wrapper says
nothing about the format of the log body in `line`.

```bash
logcli --addr="<ADDRESS>" --org-id="<TENANT>" query \
  --since=1h --limit=10 --include-common-labels -o jsonl '<LOGQL>'
```

For exports, set the requested window and limit and redirect stdout to a new
file at the requested destination. Report any cap on the export.

## Count matches

Use an instant metric query for a total across streams. Substitute the
selector and any filters for `<LOGQL>`.

```bash
logcli --addr="<ADDRESS>" --org-id="<TENANT>" instant-query \
  'sum(count_over_time(<LOGQL> [1h]))'
```

## Tail live

Always bound the tail with `timeout`. Use 30 seconds unless the user or local
configuration specifies another duration.

```bash
timeout 30 logcli --addr="<ADDRESS>" --org-id="<TENANT>" query \
  --tail --delay-for=2 --include-common-labels '<LOGQL>'
```
