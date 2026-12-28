# Reporting API for connected agents

The reporting API lets an external agent discover and read operational reports from eBay Management. It provides read-only access. It cannot update returns, move inventory, dispatch shipments, or change settings.

## Create a key

1. Sign in as the user whose reporting access the agent should use.
2. Open **Settings → Profile → Reporting API access**.
3. Enter a key name, select the required reports, and optionally enable reporting analytics if your role allows it.
4. Select **Create key** and copy the key immediately. It is shown only once.
5. Store the key in the agent's secret store as an environment variable. Do not put it in source control, prompts, or logs.

Keys expire after 90 days. Revoke a key from the same Settings page when it is no longer needed. Access is checked against the owner's current permissions and account assignments on every request. Changing the owner's security session version also invalidates existing keys.

## Connect

Use the application's HTTPS origin as the base URL. Send the key in the Authorization header on each reporting request.

~~~sh
export RMA_BASE_URL="https://ebay.txparts.io"
# Set RMA_REPORTING_TOKEN securely in your agent's environment.
curl --fail-with-body "$RMA_BASE_URL/api/reporting" \
  -H "Authorization: Bearer $RMA_REPORTING_TOKEN"
~~~

The catalog lists the reports available to this key, their columns, supported filters, and endpoint paths. It also indicates whether analytics is available.

| Endpoint | Purpose |
| --- | --- |
| `GET /api/reporting` | Discover authorized reports and analytics |
| `GET /api/reporting/reports/{reportId}` | Read a selected report |
| `GET /api/reporting/analytics` | Read dashboard analytics when enabled |
| `GET /api/reporting/openapi` | Download the public OpenAPI 3.1 specification |

Import the OpenAPI specification into the agent's tool configuration if it supports OpenAPI. Configure bearer authentication separately using the secret store. The agent should first call the catalog, choose a listed report, and use only the filters advertised for that report.

## Read a report

For example, the catalog may include the `rma-master` report.

~~~sh
curl --fail-with-body \
  "$RMA_BASE_URL/api/reporting/reports/rma-master?startDate=2026-12-01&endDate=2026-12-31&limit=100&offset=0" \
  -H "Authorization: Bearer $RMA_REPORTING_TOKEN"
~~~

Report responses contain `definition`, `data`, and `pagination`. Use `pagination.nextOffset` and `pagination.nextLimit` for the next page when they are non-null. The default limit is 100 and the maximum is 1,000. Offset plus limit must be at most 9,999. If `hasMore` is true and `nextOffset` is null, narrow the date range or other supported filters.

Supported filters include `startDate` and `endDate` in YYYY-MM-DD format, and `accountId` as an eBay account UUID where advertised by the catalog. Date ranges include the entire end date in UTC. The analytics endpoint also accepts `destination` and `search`.

Requests are limited to 60 per minute per key. A 401 response means the key is missing, expired, revoked, or invalidated. A 403 means the key or owner lacks access. A 400 means the filters are invalid. For 429 or 503, retry with backoff. Responses use `{"error":"..."}` for errors.

Report reads are audited under the key owner's identity. Give the agent only the reports it needs, since some reports contain buyer or operational information.
