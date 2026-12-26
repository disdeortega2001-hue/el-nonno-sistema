import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const rulesPath = resolve(process.cwd(), "firestore.rules");
const blueprintPath = resolve(process.cwd(), "firebase-blueprint.json");

const rules = readFileSync(rulesPath, "utf8");
const blueprint = JSON.parse(readFileSync(blueprintPath, "utf8")) as {
  entities: Record<string, unknown>;
  firestore: Record<string, unknown>;
};

describe("Firestore Security Rules & Dirty Dozen Invariants", () => {
  it("enforces rules_version 2 and starts with a default-deny catch-all", () => {
    expect(rules).toContain("rules_version = '2';");
    const firstMatchIdx = rules.indexOf("match /{document=**}");
    const usersMatchIdx = rules.indexOf("match /users/{userId}");
    expect(firstMatchIdx).toBeGreaterThan(-1);
    expect(firstMatchIdx).toBeLessThan(usersMatchIdx);
    expect(rules).toContain("allow read, write: if false;");
  });

  it("covers every collection defined in firebase-blueprint.json", () => {
    const expectedPaths = [
      "/test/{docId}",
      "/users/{userId}",
      "/users/{userId}/private/{docId}",
      "/admins/{userId}",
      "/memberInvites/{inviteId}",
      "/settings/{settingId}",
      "/counters/{counterId}",
      "/categories/{categoryId}",
      "/products/{productId}",
      "/product_costs/{productId}",
      "/clients/{clientId}",
      "/suppliers/{supplierId}",
      "/sales_docs/{docId}",
      "/payments/{paymentId}",
      "/purchases/{purchaseId}",
      "/stock_movements/{movementId}",
      "/cash_closings/{dayId}",
      "/employees/{employeeId}",
    ];
    for (const p of expectedPaths) {
      expect(blueprint.firestore).toHaveProperty(p);
    }

    const matchTokens = [
      "match /test/{docId}",
      "match /users/{userId}",
      "match /private/{docId}",
      "match /admins/{userId}",
      "match /memberInvites/{inviteId}",
      "match /settings/{settingId}",
      "match /counters/{counterId}",
      "match /categories/{categoryId}",
      "match /products/{productId}",
      "match /product_costs/{productId}",
      "match /clients/{clientId}",
      "match /suppliers/{supplierId}",
      "match /sales_docs/{docId}",
      "match /payments/{paymentId}",
      "match /purchases/{purchaseId}",
      "match /stock_movements/{movementId}",
      "match /cash_closings/{dayId}",
      "match /employees/{employeeId}",
    ];
    for (const token of matchTokens) {
      expect(rules).toContain(token);
    }
  });

  it("Dirty Dozen #1 & #2: blocks uninvited self-activation and self role/active update", () => {
    expect(rules).toContain(
      "(isOwner(userId) && incoming().active == false && incoming().role == 'empleado')",
    );
    expect(rules).toContain("hasMatchingInvite(incoming().role)");
    expect(rules).toContain("incoming().active == existing().active");
    expect(rules).toContain("incoming().role == existing().role");
    expect(rules).toContain("!(userId == request.auth.uid && incoming().active == false)");
  });

  it("Dirty Dozen #3: requires email_verified == true and bootstraps only inversioneselnonno2025ca@gmail.com", () => {
    expect(rules).toContain("request.auth.token.email_verified == true");
    expect(rules).toContain("inversioneselnonno2025ca@gmail.com");
    expect(rules).not.toContain("disdeortega2001@gmail.com");
    expect(rules).toContain("hasVerifiedEmail()");
    expect(rules).toContain("(userId != request.auth.uid || !isBootstrapAdmin())");
  });

  it("Dirty Dozen #4 & #7: enforces strict hasAll/hasOnly and isValidId regex + sizes", () => {
    expect(rules).toContain("id.matches('^[a-zA-Z0-9_\\\\-]+$')");
    expect(rules).toContain("data.keys().hasAll(");
    expect(rules).toContain("data.keys().hasOnly(");
    expect(rules).toContain("affectedKeys().hasOnly(");
  });

  it("Dirty Dozen #5 & #6: isolates PII and prohibits blanket list reads", () => {
    expect(rules).toContain("match /private/{docId}");
    expect(rules).toContain("(isOwner(userId) || isAdmin())");
    expect(rules).not.toMatch(/allow\s+list\s*:\s*if\s*isSignedIn\(\)\s*;/);
    expect(rules).not.toMatch(/allow\s+read\s*:\s*if\s*true\s*;/);
    expect(rules).toContain("resource.data.bizId == 'el-nonno'");
  });

  it("Dirty Dozen #8, #9, #10, #11, #12: enforces timestamps, created_by, tier updates, existsAfter, terminal state", () => {
    expect(rules).toContain("incoming().createdAt == request.time");
    expect(rules).toContain("incoming().updatedAt == request.time");
    expect(rules).toContain("incoming().createdAt == existing().createdAt");
    expect(rules).toContain("incoming().created_by == request.auth.uid");
    expect(rules).toContain("incoming().created_by == existing().created_by");
    expect(rules).toContain(
      "incoming().diff(existing()).affectedKeys().hasOnly(['stock', 'updatedAt'])",
    );
    expect(rules).toContain(
      "existsAfter(/databases/$(database)/documents/sales_docs/$(incoming().doc_id))",
    );
    expect(rules).toContain(
      "existsAfter(/databases/$(database)/documents/products/$(incoming().product_id))",
    );
    expect(rules).toContain("existing().status != 'anulada'");
  });

  it("allows admin list queries on users, admins, and memberInvites without unfilterable resource.data type checks", () => {
    expect(rules).not.toMatch(
      /allow\s+list\s*:\s*if\s*isAdmin\(\)\s*&&\s*resource\.data\.[a-zA-Z0-9_]+\s+is\s+string/,
    );
    expect(rules).toContain("match /private/{docId}");
    expect(rules).toContain("allow list: if false;");
  });

  it("isolates product_costs, purchases, and cash_closings reads to admin and empleado only", () => {
    for (const blockName of ["product_costs", "purchases", "cash_closings"]) {
      const start = rules.indexOf(`match /${blockName}/`);
      expect(start).toBeGreaterThan(-1);
      const snippet = rules.slice(start, start + 260);
      expect(snippet).toMatch(/allow\s+get:\s*if\s*isAdminOrEmpleado\(\)/);
      expect(snippet).toMatch(/allow\s+list:\s*if\s*isAdminOrEmpleado\(\)/);
    }
  });
});
