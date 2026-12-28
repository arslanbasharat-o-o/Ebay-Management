# Agent return actions

The read-only reporting keys remain read-only. An administrator can enable
`POST /api/reporting/actions` by configuring three server-side secrets and
identifiers:

- `EBAY_AGENT_ACTION_TOKEN` is a random bearer credential of at least 32 characters.
- `EBAY_AGENT_ACTION_USER_ID` identifies the active user whose permissions and
  account assignments govern every action.
- `EBAY_AGENT_CONFIRMATION_SECRET` is a separate random signing secret of at
  least 32 characters. Keep both secrets out of Git and logs.

Send the bearer credential in the Authorization header. Propose with
`{"mode":"propose","rmaId":"<uuid>","toStatus":"ACCEPTED","reason":"Reviewed"}`.
The response contains the proposed change and a five-minute confirmation token.
Show the change to the user and obtain confirmation before sending
`{"mode":"confirm","confirmationToken":"<token>"}`. The other supported
transition is ACCEPTED to AWAITING_SHIPMENT. Each request rechecks the user's
permissions and account scope. Confirmation checks the current status under a
row lock and records the transition in the normal audit history. Physical
receiving, disposition and cancellation remain in their dedicated workflows.
