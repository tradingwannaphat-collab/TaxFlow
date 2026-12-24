# Security Specification & Payload-First TDD

## 1. Data Invariants
1. Every document in `companySettings`, `taxInvoices`, `handoverBatches`, and `billingTrackers` belongs strictly to a single authenticated, email-verified owner (`ownerId == request.auth.uid`).
2. `companySettings/{userId}` document ID MUST equal `request.auth.uid`.
3. `ownerId` and `createdAt` are immutable after creation; `createdAt == request.time` on create and `updatedAt == request.time` on create/update.
4. No shadow fields are permitted on create (`hasAll` + `hasOnly`) or update (`affectedKeys().hasOnly(...)`).
5. All string fields enforce explicit `.size()` bounds; `period` matches `^\d{4}-\d{2}$`; document IDs match `^[a-zA-Z0-9_\-]+$` (length <= 128).
6. `auditFlags` is strictly bounded to `size() <= 10` and element 0 (when non-empty) must be a string.
7. Once a `handoverBatches` document reaches terminal status `'acknowledged'`, non-reopen arbitrary edits to totals/metadata are blocked (only immutable inspection or deletion prohibited after acknowledgment).
8. `allow list` rules strictly evaluate `resource.data.ownerId == request.auth.uid` — never delegated solely to client queries.

## 2. The "Dirty Dozen" Attack Payloads (All Must Yield `PERMISSION_DENIED`)
1. **Unauthenticated read**: `GET /taxInvoices/inv-1` with `auth = null`.
2. **Unverified email write**: `CREATE /taxInvoices/inv-1` with `email_verified: false`.
3. **Cross-tenant spoofed ownerId**: User A creates `taxInvoices/inv-2` with `ownerId: "userB"`.
4. **Cross-tenant list scrape**: User A lists `/taxInvoices` without matching `ownerId == "userA"`.
5. **Shadow field injection on create**: Adding `"isAdmin": true` to `taxInvoices` payload.
6. **Shadow field injection on update**: Updating `taxInvoices` with `"extraFlag": "x"`.
7. **ID poisoning**: `CREATE /taxInvoices/bad id with spaces!` or >128 char ID.
8. **Period regex violation**: `period: "Dec-2025"` instead of `"2568-12"`.
9. **Client timestamp forgery**: `createdAt: "2020-01-01T00:00:00Z"` instead of `request.time`.
10. **Immutable ownerId hijack**: `UPDATE /billingTrackers/bt-1` changing `ownerId`.
11. **Unbounded array DoW**: `auditFlags` with 25 items exceeding limit 10.
12. **Terminal state bypass**: `UPDATE /handoverBatches/hb-1` altering `totalAmount` when existing `status == 'acknowledged'`.
