# Security Specification — El Nonno Cloud (Firestore)

## 1. Data Invariants

1. **Private Business Gate (Zero-Trust)**: No unauthenticated, unverified (`email_verified != true`), or unapproved Google user can read, list, or modify ANY business collection (`/settings`, `/counters`, `/categories`, `/products`, `/clients`, `/suppliers`, `/sales_docs`, `/payments`, `/purchases`, `/stock_movements`, `/cash_closings`).
2. **No Self-Assigned Privileges**: A new user cannot grant themselves `active: true` or `role: "admin"` during `/users/{userId}` creation unless they are the verified bootstrap admin (`inversioneselnonno2025ca@gmail.com`) or hold a matching admin-issued `/memberInvites/{inviteId}` document.
3. **PII Isolation**: User email addresses reside exclusively inside `/users/{userId}/private/contact` (readable only by `isOwner(userId)` or `isAdmin()`) and `/memberInvites/{inviteId}` (readable only by `isAdmin()` or the verified email holder). `/users/{userId}` stores zero PII.
4. **Immutable Ownership & Timestamps**: `createdAt`, `created_by`, and `bizId` are immutable once written; `createdAt == request.time` on create and `updatedAt == request.time` on update across all entities.
5. **Tiered Identity Separation**:
   - `admin`: full control over `/settings`, `/users`, `/admins`, `/memberInvites`, and all operational records (cannot deactivate own admin profile).
   - `empleado`: active business operator; can manage sales, payments, purchases, cash closings, inventory, categories, clients, and suppliers; cannot modify `/settings`, `/users`, `/admins`, or `/memberInvites`.
   - `vendedor`: read-only catalog/sales visibility; can create `sales_docs`, `payments`, `stock_movements`, increment `counters`, and deduct `products.stock` (`['stock', 'updatedAt']` only) during point-of-sale checkout; cannot read `/product_costs`, `/purchases`, `/cash_closings`, or `/employees`; cannot edit prices/costs, void invoices, register purchases, or touch `/settings`.
6. **Referential Integrity & Atomicity**:
   - Creating a `payment` requires `doc_id` to exist atomically via `existsAfter(/databases/$(database)/documents/sales_docs/$(incoming().doc_id))`.
   - Creating a `stock_movement` requires `product_id` to exist atomically via `existsAfter(/databases/$(database)/documents/products/$(incoming().product_id))`.
   - Creating a `sales_doc` with non-null `client_id` requires `exists(/databases/$(database)/documents/clients/$(incoming().client_id))`.
   - Creating a `purchase` with non-null `supplier_id` requires `exists(/databases/$(database)/documents/suppliers/$(incoming().supplier_id))`.
   - Creating a `product` with non-null `category_id` requires `existsAfter(/databases/$(database)/documents/categories/$(incoming().category_id))`.
   - Terminal invoice state (`status == "anulada"`) and voided purchases (`status == "anulada"`) cannot be mutated further by non-admins.
7. **Strict Key & Size Boundaries**: Every write validates exact required + allowed keys via `hasAll` + `hasOnly` (on create) and `affectedKeys().hasOnly(...)` (on update), plus strict `.size()` limits on all strings and lists to prevent Ghost Field injection and Denial-of-Wallet 1MB payload attacks.

---

## 2. The "Dirty Dozen" Adversarial Payloads

| # | Attack Vector | Target Path | Malicious Payload / Context | Expected Result |
|---|---------------|-------------|-----------------------------|-----------------|
| 1 | **Privilege Escalation on Signup** | `CREATE /users/{attackerUid}` | `{ id: attackerUid, display_name: "Hacker", active: true, role: "admin", createdAt: serverTime, updatedAt: serverTime }` by non-bootstrap user without invite | `PERMISSION_DENIED` |
| 2 | **Self-Role Update Escalation** | `UPDATE /users/{vendedorUid}` | `{ active: true, role: "admin", updatedAt: serverTime }` by `vendedorUid` | `PERMISSION_DENIED` |
| 3 | **Email Spoofing (Unverified Email)** | `READ/CREATE /settings/main` | Token has `email: "inversioneselnonno2025ca@gmail.com"` with `email_verified: false` | `PERMISSION_DENIED` |
| 4 | **Ghost / Shadow Field Injection** | `CREATE /products/{id}` | Valid product fields plus `{ isFeatured: true, secretBackdoor: "x" }` | `PERMISSION_DENIED` |
| 5 | **PII Blanket Scrape** | `GET /users/{otherUid}/private/contact` | Authenticated non-admin (`empleadoUid`) reading `adminUid` private contact doc | `PERMISSION_DENIED` |
| 6 | **Blanket Unscoped List Query** | `LIST /sales_docs` | Query executed by pending (`active: false`) user or without `bizId == "el-nonno"` | `PERMISSION_DENIED` |
| 7 | **ID Poisoning (Resource Exhaustion)** | `CREATE /products/{1500_char_or_bad_id}` | Doc ID `"bad/../../id"` or 200-char ID string | `PERMISSION_DENIED` |
| 8 | **Client Timestamp Forgery** | `CREATE /sales_docs/{id}` | `{ ..., createdAt: "2020-01-01T00:00:00Z", updatedAt: "2020-01-01T00:00:00Z" }` (not `request.time`) | `PERMISSION_DENIED` |
| 9 | **Identity Spoofing (`created_by`)** | `CREATE /sales_docs/{id}` | `{ ..., created_by: "adminUid" }` sent by `vendedorUid` | `PERMISSION_DENIED` |
| 10 | **Vendedor Price/Catalog Tampering** | `UPDATE /products/{id}` | `{ price_detal: 0.01, updatedAt: serverTime }` sent by `vendedorUid` | `PERMISSION_DENIED` |
| 11 | **Orphaned Payment Write** | `CREATE /payments/{id}` | `{ ..., doc_id: "nonexistent-doc-id" }` without valid `sales_docs` parent | `PERMISSION_DENIED` |
| 12 | **Terminal State Bypass (Un-voiding)** | `UPDATE /sales_docs/{voidedId}` | Changing `status` from `"anulada"` back to `"pagada"` by `empleadoUid` | `PERMISSION_DENIED` |
