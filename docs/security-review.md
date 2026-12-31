# Security review and operational policy

## Scope

This document records the application's security controls, automated checks and known limitations. It is not a penetration-test report or an independent security audit. A passing test suite does not prove that the application is free of vulnerabilities.

## Assets and trust boundaries

The main assets are account credentials, session cookies, TOTP encryption material, one-time recovery codes, account-owned person/pet records, audit events and the SQLite database file.

The browser is treated as untrusted. API authorization is enforced by the backend, not by hiding frontend controls. A pet's `owner_id` is a person relationship; `created_by` is the account-level access-control owner.

## Implemented protections

- Passwords are stored using Node.js scrypt; registration checks the Pwned Passwords range API using k-anonymity.
- Browser sessions use HttpOnly, SameSite cookies. Unsafe cookie-authenticated requests require a matching CSRF cookie/header and same-origin validation.
- Session JWTs include a token version checked against the database. Logout and MFA changes increment the version.
- MFA TOTP secrets are encrypted with AES-256-GCM. New recovery codes contain 128 bits of randomness, are stored as hashes and are consumed with a database compare-and-swap so simultaneous challenges cannot both consume the same code. The verifier continues to accept legacy 64-bit codes already issued before this change. Accepted TOTP moving counters are stored and atomically advanced to prevent replay across separate challenges.
- Login and MFA endpoints use persistent SQLite-backed rate limits. Requests fail closed if the rate-limit store is unavailable.
- People and pets are scoped by `created_by`; administrative operations require an administrator account with MFA enabled.
- SQL values are parameterized and sort columns are selected from allowlists. Search text and record text fields have explicit length and Unicode validation.
- JSON request bodies are limited to 16 KiB and oversized bodies return JSON 413 errors. Unknown API routes return JSON 404 responses. Static dotfiles are denied. Development binds to loopback by default; production binds to all interfaces unless `HOST` is set.
- CSV output neutralizes spreadsheet formula prefixes. Security headers and content-security policies are applied by Express.
- Legacy data migration is transactional and refuses to silently discard rows with missing owners.
- Pet profile, health-record and weight endpoints first verify access to the parent pet. Child records follow the pet's current account ownership after an administrator transfer; their `created_by` field remains an audit attribution. Microchip values are unique per account. Date-only inputs are calendar-validated and future performed/measurement dates are rejected.
- The care dashboard scopes due items through the parent pet. Marking a repeating record complete uses a SQLite write transaction to mark the source and create the next occurrence together; the completion timestamp and next-record reference make retries idempotent.
- Account export excludes password hashes, MFA secrets and raw share tokens. Account deletion requires the current password, protects the last administrator and removes account-owned data in one transaction; historical audit events linked to the account are anonymized before an anonymous deletion event is retained.
- Share links use 256-bit random tokens stored only as SHA-256 hashes, expire within 30 days, can be revoked, and are revoked on pet ownership transfer. Household grants are also revoked on transfer so the previous household cannot retain access under the new owner. Public summaries omit owner identity, private notes and cost/batch details; token paths are redacted from request logs.
- Email verification tokens are hashed, expire after 30 minutes and require explicit POST confirmation. Reminder emails are queued only for verified addresses; the outbox uses idempotency keys, bounded retries and a configured HTTPS webhook.
- Private calendar feeds use 256-bit random tokens stored only as SHA-256 hashes, expire within 90 days and can be revoked. ICS output omits private notes/costs, escapes text and folds UTF-8 lines to the RFC 5545 limit; feed paths are redacted from logs.

## Household access, medication records and private documents

- Pet ownership remains the authority for household administration. The owner can grant or restore one account as `editor` or `viewer`; revocation timestamps preserve history while immediately removing active access. Administrators retain administrative access. Editors can write pet profile/care, medication and document data; viewers can read but cannot mutate. Only owners can grant or revoke household membership or delete/transfer the pet.
- Pet list, detail, species and CSV endpoints include active household members. Care endpoints check the parent pet and distinguish read from write access. A revoked member is denied on subsequent requests; the API does not rely on frontend visibility for authorization.
- Medication courses store the medication name, owner-entered instructions and date range. Dose records store scheduled time, amount/unit text, optional administration time and notes. ISO calendar dates and timezone-qualified timestamps are validated, duplicate scheduled course/time pairs return a conflict, and mutation events are audited. The application does not prescribe, calculate or recommend medication or dosage.
- Document uploads accept one PDF, PNG or JPEG file per request, capped at 10 MiB. The server validates multipart structure, declared MIME type and file signature, generates an opaque UUID storage key, and writes files with restrictive permissions under `PRIVATE_DOCUMENTS_DIR` outside the static web root. Downloads require current pet access and are forced as attachments with `nosniff` and `private, no-store` headers. Editors/owners can upload and delete; viewers can list/download. Original filenames are metadata only and never form filesystem paths.
- The Docker image and Compose service place private files under `/data/private-documents`, within the persistent `/data` volume. Pet, person and account deletion remove associated stored files after the database deletion commits; filesystem cleanup failures are logged and do not expose document content.
- These controls reduce common upload and cross-account risks but do not replace malware scanning, content disarm/reconstruction, encryption-at-rest, per-account storage quotas, or an independent penetration test. Operators must protect the private volume and backups as sensitive records.

## Automated attack-oriented coverage

The test suites exercise representative cases for:

- Invalid credentials, duplicate/concurrent registration, login and MFA challenge flows.
- Cross-origin login/registration attempts, missing CSRF proof, session revocation and ownership isolation.
- Reuse of an MFA challenge, concurrent reuse of one recovery code across separate challenges, and concurrent replay of one TOTP counter.
- Rate-limit behavior and database failure handling.
- Invalid IDs, unsafe sort keys, invalid pagination, SQL LIKE wildcard escaping, malformed search input, malformed JSON and oversized JSON bodies.
- Oversized text fields, control characters, bidi formatting controls and unpaired Unicode surrogates.
- CSV formula injection, migration rollback and API error responses.
- Pet-care input validation, parent-pet ownership isolation, profile uniqueness, date bounds, weight constraints and cascade deletion of care history.
- Dashboard due-window boundaries, leap-year/month-end arithmetic, account scoping, invalid window sizes, recurring completion and concurrent duplicate completion attempts.
- Account export/deletion, last-admin protection, expiring/revoked share links, limited public summaries, email verification, unverified reminder blocking, outbox retry behavior, retention cleanup and private iCalendar feed expiry/revocation/escaping.
- SQLite online backup and integrity-checked restore scripts.
- Frontend cookie restoration, credentialed requests and CSRF header attachment.

CI runs backend and frontend tests and builds, dependency audits at the configured severity threshold, and a production Docker image build.

## MFA challenge lifecycle

Login challenges expire after five minutes. On an MFA-enabled password login, the application opportunistically removes expired challenges and consumed challenges older than 24 hours. This bounds stale challenge storage during normal login activity; it is not a continuously running cleanup worker.

## Audit-log retention

Audit events include actor, action, entity identifiers, timestamp and request IP address. They deliberately exclude passwords, session tokens and MFA secrets. Audit writes are not transactionally coupled to every domain mutation, so this log is an operational security trail rather than a tamper-proof or fully atomic ledger.

**Project retention policy: 365 days.** The notification worker deletes audit rows older than 365 days, sent/failed outbox messages older than 90 days, completed reminder rows older than 365 days, and share-link metadata 30 days after expiry or revocation. Expired email-verification tokens are cleared. Pending outbox messages and pending reminders are retained. The worker runs in non-test deployments even when no email webhook is configured; without a provider, delivery remains queued. Operators must align these defaults with applicable legal and security requirements and ensure backups have a separate documented expiry policy.

## Deployment assumptions and limitations

- Deploy behind HTTPS. Configure `APP_ORIGIN` to the exact browser origin when a reverse proxy or custom domain is used.
- Do not enable Express `trust proxy` unless the trusted proxy chain is explicitly configured; client IP handling affects rate limiting and audit metadata.
- SQLite operations use better-sqlite3 synchronously on the Node.js event loop. Keep the workload small, queries bounded and the database on reliable local storage. Multiple hosts with separate SQLite files do not share rate-limit state.
- Back up `MFA_ENCRYPTION_KEY` securely. Losing it makes enrolled TOTP secrets unreadable.
- Protect the database and backups as sensitive data. Pet notes and care history can contain personal details; collect only what is needed and restrict access. Account export/deletion and backup/restore scripts are implemented, but an actual production backup/restore rehearsal and deployment review remain operator responsibilities.
- No claim is made that every possible attack has been tested. Manual penetration testing, production configuration review, infrastructure review and independent security assessment remain outside automated CI.

## Recommended pre-deployment checks

1. Run backend and frontend tests and production builds on the exact commit.
2. Run `npm audit --audit-level=moderate` in both dependency trees and review any exceptions.
3. Verify TLS, cookie flags, CSP and other response headers at the deployed public origin.
4. Verify registration policy, JWT and MFA key provisioning, proxy trust and database file permissions.
5. Exercise backup and restore on a separate environment.
6. Review logs and audit data for accidental personal data or secrets.
7. Perform an independent security review before storing real household or health-related records.
