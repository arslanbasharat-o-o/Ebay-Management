# Package tracking with 17TRACK

17TRACK is the only external tracking integration. The application uses its [official v2.4 API](https://api.17track.net/en/doc).

## Configuration

In **Settings → App status**, enter your 17TRACK API key and select **Save API key**. The server verifies the key through `getquota` before saving it encrypted with AES-256-GCM. The key is never returned to the browser or recorded in audit logs. Changing `BETTER_AUTH_SECRET` requires re-entering the integration key.

The saved Settings key takes precedence over the optional `TRACKING_17TRACK_API_KEY` environment variable. Removing a saved key falls back to that environment value, if configured. No AfterShip or scraper fallback is used.

## Return tracking

Creating or changing a tracked return requests tracking information. Numbers not yet registered with 17TRACK are registered once, then checked for scans. Initial carrier results can take several minutes. Missing scans remain unknown; no carrier event, delivery date, or location is invented.

A server worker checks for due returns every minute in batches of ten. Tracked returns are automatically refreshed every five minutes; initial registrations without carrier scans are retried after two minutes. A shared Redis lock prevents duplicate worker batches across app processes. Archived and terminal returns, and parcels already reported delivered, are excluded. The return page refreshes saved carrier details while it is open, and manual refresh remains available.

Carrier delivery of a warehouse return advances it to **Delivered awaiting check-in**. Physical receipt, item counts, serials, stock quarantine, and approval still require authorized staff. Completing check-in opens the next-step page directly for users with access. Delivery of a supplier return does not create a warehouse check-in.

Distinct carrier scans are retained by timestamp, description, and location. Provider errors preserve the last known scan and show an actionable message.

## Outbound shipments

Open a shipment and select **Refresh** in **Delivery details** to load its current 17TRACK status and scans. Outbound tracking is fetched on demand and does not change picking, packing, dispatch, or inventory. Results stay on the current screen until it is reloaded.

## Verification limits

Automated contract tests exercise registration, structured statuses, pending results, malformed responses, invalid dates, missing credentials, and provider errors. Live account authentication and real carrier scans require the user's valid 17TRACK key and trackable package numbers. No example key or package is inserted into production.
