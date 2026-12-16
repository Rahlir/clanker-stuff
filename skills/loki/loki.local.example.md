# Local logging conventions

## Storefront (storefront-* services)

- Aliases: web = storefront-web, checkout = storefront-checkout
- Default environment: staging
- Stream labels: `app` for service, `environment` for environment
- JSON body: `level` (info, warning, error), `request_id`, `trace_id`

## Fulfillment (fulfillment-* services)

- Aliases: worker = fulfillment-worker, shipping = fulfillment-shipping
- Default environment: test
- Stream labels: `service_name` for service, `deployment_environment_name` for environment
- OTLP structured metadata: `severity_text` (INFO, WARN, ERROR), `request_id`, `trace_id`
- Body: plain text message

## Direct logcli access (optional)

| Environments | Loki address | Tenant ID |
|---|---|---|
| staging, test | https://loki.example.internal | example |
