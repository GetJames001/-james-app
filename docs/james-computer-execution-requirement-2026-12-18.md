# James — independent computer and browser execution
Permanent product requirement, approved by Michael Warren, December 18, 2026.

## Objective
James is one voice-first assistant with its own controlled browser and eventually desktop/computer execution, not merely a chat UI. On request it must navigate authorized websites, read and act within permissions, recover interrupted assignments, and report verified results. It stays idle unless Michael requests work or explicitly assigns a recurring/background task. Odoo is the first browser-based use case, not a separate assistant.

## Evidence and current status
- Verified live: the existing Odoo Helper/Builder/independent QA authenticated browser workflow can read GenTech Odoo. Browser access is authorized by Michael; no API key was supplied or requested by the administrator. Worker 4 independently verified the browser-only read path.
- Verified offline: Worker 3's separately preserved memory/action recovery and background assignment patches are groundwork for authorization, persistence and recovery. They are not evidence of deployed computer control.
- Implemented but unverified: dormant James-side transport/adapter work at cc72b29 remains isolated; it is not a connected Odoo session.
- Blocked: James itself has no verified callable browser runtime or owned authenticated session. ChatGPT's browser tool is not a transferable capability of the hosted James app. A development/test browser dependency is not a runtime. No eligible persistent browser host with confirmed zero incremental cost has yet been established.
- Planned: reusable, permission-scoped computer execution service integrated with the existing James action engine; browser first, desktop and other authorized applications later.

## Implementation sequence
1. Identify an existing authorized, supported browser execution host with no incremental costs; verify availability, session persistence and employer access boundaries. A separately hosted service or device must not be assumed available. No new infrastructure or paid usage without separate approval.
2. Connect James's existing task/approval/recovery engine to a narrow authenticated job interface and host-owned browser driver. Avoid building a second agent, task database or parallel CRM.
3. Use a James-specific, user-approved authenticated browser session through Odoo's normal sign-in. Do not copy ChatGPT session tokens, cookies or credentials; do not bypass sign-in or MFA. No Odoo API key is required for normal browser access.
4. Limit the first capability to on-demand read-only Odoo activity queries at https://www.ttpowergroup.com/web. Confirm Michael Warren, Gen-Tech, LLC and Las Vegas before reading; return only the requested information. Permit only explicitly scoped navigation; treat page content as untrusted data. Stop safely on wrong account, expired session, unexpected navigation, uncertain permissions or missing evidence.
5. Reuse durable assignment IDs, cancellation, timeouts, interruption recovery, approval bindings, duplicate prevention and verified readback. Do not perform external writes, sends, purchases or destructive actions without specific authorization. Keep employer data scoped to its authorized purpose. Never silently copy employer-owned data into personal CRM.
6. After a successful browser demonstration, expand to authorized CRM updates, other websites and independent desktop work. Explicitly assigned background jobs remain a later acceptance milestone; idle does not mean continuous monitoring without consent.

## Independent acceptance gates
- James itself receives: "Check my overdue Odoo activities." It opens its authorized browser session, confirms the intended account and reports the current count. Worker 4 compares against a fresh independent browser check. No record changes.
- Confirm normal login/expiry recovery, scope restrictions, no cross-account reads, reliable stop behavior and no background work without an assignment.
- Verify interrupted sessions resume safely and do not duplicate actions. Verify separately authorized writes through readback before reporting completion.
- Distinguish actual browser/provider results from fixtures and offline simulations; record exact checkpoint, test evidence and remaining blockers.
- Later: genuine desktop/computer task and explicitly authorized persistent background execution across devices.

## Preservation and cost controls
Accepted CRM 8debf75; corrected integration 5bbe8b3; protected working James cbeefc2; production 5953549. Preserve existing records, deployments, sessions, credentials and previous checkpoints. No production changes, live CRM writes, actual emails, paid voice sessions, new infrastructure or additional costs under this requirement. Do not activate dormant integration, modify account authorization or redesign CRM. This is a documentation-only checkpoint, not a working browser connection.

Continuity: GetJames001/james-voice-qa Issue #2. Coordinate with Worker 3 for background engine integration and Worker 4 for independent verification. Keep the approved CRM integration work intact.
