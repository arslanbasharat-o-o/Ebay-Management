import { appendFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import process from "node:process";

const environmentFile = process.env.GITHUB_ENV;
if (!environmentFile) {
  throw new Error("GITHUB_ENV must point to the CI runner environment file.");
}

const base32Alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const randomBase32 = (length = 32) =>
  [...randomBytes(length)].map((byte) => base32Alphabet[byte & 31]).join("");
const randomPassword = () => `Ci-${randomBytes(24).toString("base64url")}!`;
const accountId = "e1000000-0000-4000-8000-000000000001";
const unassignedAccountId = "e1000000-0000-4000-8000-000000000002";
const locationId = "b1000000-0000-4000-8000-000000000001";

const persona = (role, assignments = {}) => ({
  role,
  email: `${role.toLowerCase()}@ci.example.test`,
  password: randomPassword(),
  totpSecret: randomBase32(),
  name: `CI ${role.replaceAll("_", " ")}`,
  ...assignments,
});

const users = {
  ADMIN: persona("ADMIN"),
  MANAGER: persona("MANAGER", { assignedAccounts: [accountId], assignedLocation: locationId }),
  EBAY_STAFF: persona("EBAY_STAFF", {
    assignedAccounts: [accountId],
    unassignedAccountId,
  }),
  WAREHOUSE_STAFF: persona("WAREHOUSE_STAFF", {
    assignedAccounts: [accountId],
    assignedLocation: locationId,
  }),
  VIEW_ONLY: persona("VIEW_ONLY", { assignedAccounts: [accountId] }),
};

appendFileSync(environmentFile, `E2E_TEST_USERS_JSON=${JSON.stringify(users)}\n`);
console.log("Created disposable E2E personas for this CI run.");
