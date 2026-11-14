import { mergeTests } from "@playwright/test";
import { authTest, AuthFixtures, TEST_USERS, generateTotp, loginViaUI, loginViaApi, authenticateContext } from "./auth.fixture";
import { simulateBarcodeScan } from "./wedge.fixture";
import { dbHelper } from "./db.fixture";
import { ApiHelper } from "./api.fixture";

export interface ExtendedFixtures extends AuthFixtures {
  apiHelper: ApiHelper;
}

export const test = authTest.extend<{ apiHelper: ApiHelper }>({
  apiHelper: async ({ request }, use) => {
    const helper = new ApiHelper(request);
    await use(helper);
  },
});

export { expect } from "@playwright/test";
export { TEST_USERS, generateTotp, loginViaUI, loginViaApi, authenticateContext, simulateBarcodeScan, dbHelper, ApiHelper };
export type { Role, TestUser, LoginOptions } from "./auth.fixture";
export type { WedgeScanOptions } from "./wedge.fixture";
export type { DbBalanceRecord, DbAuditRecord } from "./db.fixture";
