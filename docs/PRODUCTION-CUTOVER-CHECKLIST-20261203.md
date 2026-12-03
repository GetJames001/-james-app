# James production cutover checklist

This branch is the user-validated calendar baseline at `bbf897f190c705c419d9270d929a643d4c7903f4` plus this release marker. Keep the working diagnostic branch intact. Do not publish this preview as the public destination or deploy the diagnostic branch as Production.

- Verify Vercel's Source names this exact release branch and a reviewed commit. A Ready preview is only build evidence.
- Keep the public domains on the current deployment during validation. Record the actual assigned deployment ID and confirm a rollback target before a switch.
- Use an access-protected, unassigned release candidate for checks. Confirm unauthenticated requests cannot read private routes.
- The diagnostic branch's separate Google grant is intentionally Preview-only. Do not copy it; check configuration and provider grants in their intended environment. A fresh OAuth callback must not be tested from a temporary host if it can land on the existing public deployment.
- Before cutover, prove sign-in and session persistence, Google and Outlook statuses after a reload, and read-only Chicago trip and closet reads. Recheck actual account and storage scopes. Do not write, copy, delete or reimport saved data. Redact logs.
- No new features, no OAuth or store changes to the working preview, and no deletion of the fallback build. If a check fails, leave the public route in place. On cutover, recheck the public route and roll back immediately if a required check regresses.
