# Return tracking

RMA tracking uses 17TRACK's automatic tracking and webhook updates.

## Configure the provider

1. Create a 17TRACK API account and copy its security key into `TRACKING_17TRACK_API_KEY` in the deployment environment.
2. Set the webhook URL in the 17TRACK API dashboard to `https://<app-domain>/api/webhooks/17track`.
3. Use the dashboard's webhook test and confirm it returns HTTP 200.
4. Rebuild and restart the app after adding the environment key.

The webhook verifies the `sign` header against the exact request body and API key. Tracking numbers are registered when an RMA is created or its tracking number changes. The RMA detail page shows the provider status, last scan, registration state, and recent events.

When 17TRACK reports `Delivered`, the RMA moves to `DELIVERED_AWAITING_PHYSICAL_RECEIPT` and the warehouse receives a check-in notification. This does not record physical receipt or adjust inventory; warehouse staff still completes check-in.

## Provider cadence and quota

17TRACK reports automatic checks every 6–12 hours for active shipments and every 24 hours for delivered or exception shipments. It sends an initial result shortly after registration and pushes subsequent status changes to the webhook. This is close to twice daily for active returns, but the provider controls the polling interval.

As of the provider documentation checked on November 17, 2026, new accounts receive a one-time allocation of 200 free tracking numbers. It is not a monthly allocation. Confirm the current quota and pricing in the 17TRACK dashboard before registering a larger batch.

References: [17TRACK API documentation](https://api.17track.net/en/doc), [RustFS CORS configuration](https://docs.rustfs.com/en/administration/cors).
