# Employer Odoo read-only connection readiness — 2026-12-18
Protected baselines: working cbeefc2, production 5953549, private hosted 0ab9a29.
Michael authorized routine CRM work through his existing browser only when explicitly requested; direct/unattended app access is separately controlled. Browser opened authenticated Gen-Tech Las Vegas My Activities; direct James API remains unverified.

## New dormant server-only module
- Odoo 17 JSON-RPC at the supplied employer's HTTPS origin. No automatic initialization, gateway route, production settings, credentials, or environment changes. Only fixed authenticate, check_access_rights and search_read RPCs. Redirects forbidden, browser cookies omitted, bounded reply, redacted errors.
- Requires an employer-approved dedicated least-privilege read-only API account. Explicit trusted server configuration must include database, account login and credential via approved secret store, independently verified integration UID, company ID, Michael's distinct activity assignee UID, and authorization reference. No database/UID inferred from browser URL. Requires read and denies create/write/unlink on both models before any search; repeats ACL checks before each operation.
- Reuses the existing exact identity matcher; scope and ambiguity checks remain. Activity lookup supports only res.partner and crm.lead, exact employer company and Michael's separately approved assignee, bounded due date/limit, and validates result scope; no copying full records or activities into James CRM.
- Meeting/calendar or other model support, actual customer and activity schemas and record rules, deployment/plan API entitlement, service credential storage and direct app connection are not verified. No live query attempted. No employer CRM mutation is implemented.
- Mock transport tests prove behavior offline only. Provider readback status is not proof of actual live connectivity; no new route or build deployed.

## Next activation gate
Obtain employer approval and an existing eligible credential with read-only ACLs, no entitlement purchase. Use approved secret entry, not chat or GitHub. Verify the exact approved scope with one bounded read, then independently review before enabling in private QA. Production and actual employer writes remain prohibited. No browser-session reuse or extraction.
Official Odoo 17 protocol reference: https://www.odoo.com/documentation/17.0/developer/howtos/web_services.html and https://www.odoo.com/documentation/17.0/developer/reference/external_api.html.
