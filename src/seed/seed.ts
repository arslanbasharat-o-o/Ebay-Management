import { db } from "@/lib/db";
import {
  ebayAccounts,
  externalVendors,
  users,
  accounts,
  userEbayAccountAssignments,
  userWarehouseLocationAssignments,
  warehouseLocations,
  twoFactorTable,
} from "@/lib/db/schema";
import { SEED_EBAY_ACCOUNTS } from "./data/accounts";
import { SEED_USERS, DEMO_PASSWORD_PLAIN } from "./data/users";
import { SEED_LOCATIONS } from "./data/locations";
import { SEED_VENDORS } from "./data/vendors";
import { recordAuditLog } from "@/lib/audit/logger";
import {
  encryptBackupCodes,
  encryptBase32TotpSecret,
} from "@/lib/auth/totp-secret";
import * as argon2 from "argon2";

export async function seedDatabase(): Promise<void> {
  console.log("🌱 Starting TX Parts Enterprise demonstration seed...");

  // Generate dynamic Argon2id hash for demo credentials
  const demoHash = await argon2.hash(DEMO_PASSWORD_PLAIN, {
    type: argon2.argon2id,
    memoryCost: 65536,
    timeCost: 3,
    parallelism: 4,
  });

  // 1. Seed 12 eBay Seller Accounts
  console.log("  -> Seeding 12 eBay Seller Accounts...");
  for (const acct of SEED_EBAY_ACCOUNTS) {
    await db
      .insert(ebayAccounts)
      .values(acct)
      .onConflictDoUpdate({
        target: ebayAccounts.id,
        set: {
          accountName: acct.accountName,
          accountCode: acct.accountCode,
          sellerUsername: acct.sellerUsername,
          isActive: acct.isActive,
          notes: acct.notes,
          updatedAt: new Date(),
        },
      });
  }

  // 2. Seed 20 Warehouse Locations
  console.log("  -> Seeding 20 Warehouse Locations...");
  for (const loc of SEED_LOCATIONS) {
    await db
      .insert(warehouseLocations)
      .values({
        id: loc.id,
        code: loc.code,
        name: loc.name,
        zone: loc.zone,
        locationType: loc.locationType,
        barcode: loc.barcode,
        isActive: true,
      })
      .onConflictDoUpdate({
        target: warehouseLocations.id,
        set: {
          code: loc.code,
          name: loc.name,
          zone: loc.zone,
          locationType: loc.locationType,
          barcode: loc.barcode,
          updatedAt: new Date(),
        },
      });
  }

  // 3. Seed 4 External Vendors
  console.log("  -> Seeding 4 External Vendors...");
  for (const v of SEED_VENDORS) {
    await db
      .insert(externalVendors)
      .values(v)
      .onConflictDoUpdate({
        target: externalVendors.id,
        set: {
          vendorName: v.vendorName,
          vendorCode: v.vendorCode,
          contactPerson: v.contactPerson,
          contactEmail: v.contactEmail,
          contactPhone: v.contactPhone,
          address: v.address,
          rmaPolicyNotes: v.rmaPolicyNotes,
          updatedAt: new Date(),
        },
      });
  }

  // 4. Seed 8 Users with Pre-Configured TOTP & Role Assignments
  console.log("  -> Seeding 8 Operational Personas with TOTP 2FA...");
  for (const u of SEED_USERS) {
    const encryptedTotpSecret = await encryptBase32TotpSecret(u.totpSecret);
    const encryptedBackupCodes = await encryptBackupCodes(u.backupCodes);

    // Upsert User
    await db
      .insert(users)
      .values({
        id: u.id,
        email: u.email,
        name: u.name,
        role: u.role,
        status: u.status,
        emailVerified: true,
        sessionVersion: 1,
        twoFactorEnabled: true,
      })
      .onConflictDoUpdate({
        target: users.id,
        set: {
          email: u.email,
          name: u.name,
          role: u.role,
          status: u.status,
          twoFactorEnabled: true,
          updatedAt: new Date(),
        },
      });

    // Upsert Better Auth Credential Account
    await db
      .insert(accounts)
      .values({
        id: `acc-${u.id}`,
        accountId: u.id,
        providerId: "credential",
        userId: u.id,
        password: demoHash,
      })
      .onConflictDoUpdate({
        target: accounts.id,
        set: {
          password: demoHash,
          updatedAt: new Date(),
        },
      });

    // Seed TOTP 2FA Enrollment Record
    await db
      .insert(twoFactorTable)
      .values({
        id: `2fa-${u.id}`,
        userId: u.id,
        secret: encryptedTotpSecret,
        backupCodes: encryptedBackupCodes,
      })
      .onConflictDoUpdate({
        target: twoFactorTable.userId,
        set: {
          secret: encryptedTotpSecret,
          backupCodes: encryptedBackupCodes,
        },
      });

    // Seed eBay Account Assignments
    for (const acctId of u.assignedAccountIds) {
      await db
        .insert(userEbayAccountAssignments)
        .values({
          userId: u.id,
          ebayAccountId: acctId,
          assignedBy: "SYSTEM_SEED",
        })
        .onConflictDoNothing();
    }

    // Seed Location Assignments
    for (const locCode of u.assignedLocationCodes) {
      const loc = SEED_LOCATIONS.find((l) => l.code === locCode);
      if (loc) {
        await db
          .insert(userWarehouseLocationAssignments)
          .values({
            userId: u.id,
            warehouseLocationId: loc.id,
            assignedBy: "SYSTEM_SEED",
          })
          .onConflictDoNothing();
      }
    }
  }

  // 5. Record Audit Entry
  await recordAuditLog({
    action: "DATABASE_DEMO_SEED_COMPLETED",
    entityType: "SYSTEM",
    entityId: "TXPARTS_SEED",
    metadata: {
      accountsSeeded: SEED_EBAY_ACCOUNTS.length,
      usersSeeded: SEED_USERS.length,
      locationsSeeded: SEED_LOCATIONS.length,
      vendorsSeeded: SEED_VENDORS.length,
    },
  });

  console.log("✅ Demonstration seed completed successfully.");
}

// Direct execution entry point
if (typeof require !== "undefined" && require.main === module) {
  seedDatabase()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error("❌ Seed failed:", err);
      process.exit(1);
    });
}
