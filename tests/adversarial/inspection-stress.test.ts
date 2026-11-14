/**
 * Milestone 4 Adversarial Inspection Verification Suite
 *
 * Stress-tests, generators, and adversarial oracles for:
 * 1. Pre-condition bypass across all non-RECEIVED lifecycle states (upstream & downstream)
 * 2. 15-digit Luhn mod-10 IMEI mathematical invariants, check-digit corruption fuzzer, and edge cases
 * 3. 9 Category checklist schema violations (unknown categories, missing mandatory keys, out-of-bounds metrics, malformed JSON)
 * 4. Defect photo metadata and attachments table linkage (entityType: INSPECTION_SESSION, category: DEFECT_PHOTO)
 * 5. Multi-line completion lifecycle transitions (partial line inspections vs full line completion)
 * 6. Downstream Separation of Duties immutability guarantees
 *
 * Target: Live PostgreSQL 18 (port 5432)
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { db, pool } from "@/lib/db";
import {
  rmaRecords,
  rmaLineItems,
  ebayAccounts,
  users,
  physicalReceivingSessions,
  physicalReceivingItems,
  warehouseLocations,
  inspectionSessions,
  attachments,
  serializedUnits,
  inventoryMovementSerializedItems,
  rmaStatusHistory,
} from "@/lib/db/schema";
import {
  startInspectionSession,
  submitInspectionChecklist,
  getRmaInspectionDetails,
  getInspectionSessionById,
  getInspectionQueue,
  RmaNotReadyForInspectionError,
  UnreceivedLineItemInspectionError,
  InspectionEngineError,
} from "@/lib/inspection/engine";
import {
  validateCategoryChecklist,
  validateSerialOrImei,
  InvalidChecklistDataError,
  InvalidImeiError,
  InspectionChecklistError,
  HARDWARE_CATEGORIES,
  type HardwareCategory,
} from "@/lib/inspection/checklists";
import {
  calculateLuhnCheckDigit,
  validateLuhnChecksum,
} from "@/lib/scanner/barcode";
import { createRma, type RmaStatus } from "@/lib/rma/intake";
import { confirmPhysicalReceiving } from "@/lib/receiving/session";
import { transitionRmaStatus } from "@/lib/rma/lifecycle";
import { assertInspectorCannotApprove, SoDViolationError } from "@/lib/rbac/sod";
import { ROLES } from "@/lib/rbac/roles";
import { ForbiddenError, type UserSessionContext } from "@/lib/rbac/permissions";
import { eq, inArray, and } from "drizzle-orm";

describe("Milestone 4 Adversarial Challenge: Inspection Services Stress Harness", () => {
  let isDbConnected = false;
  let testAccountId: string;
  let dockLocationId: string;
  let inspectionLocationId: string;

  let inspectorUser: UserSessionContext;
  let managerUser: UserSessionContext;
  let receivingUser: UserSessionContext;
  let shippingUser: UserSessionContext;
  let auditorUser: UserSessionContext;
  let ebayOperatorUser: UserSessionContext;
  let unassignedInspector: UserSessionContext;

  const testSuffix = `adv_${Date.now()}_${Math.floor(Math.random() * 10000)}`;

  beforeAll(async () => {
    try {
      const ping = await pool.query("SELECT 1;");
      if (ping.rows.length > 0) isDbConnected = true;

      // 1. Create Test eBay Account
      const [account] = await db
        .insert(ebayAccounts)
        .values({
          accountName: `Adversarial Test Account ${testSuffix}`,
          accountCode: `ADV_ACC_${testSuffix}`,
          sellerUsername: `tx_adv_${testSuffix}`,
          isActive: true,
        })
        .returning();
      testAccountId = account!.id;

      // 2. Create Warehouse Locations
      const [dockLoc] = await db
        .insert(warehouseLocations)
        .values({
          name: `Adv Dock Intake ${testSuffix}`,
          code: `LOC_DOCK_${testSuffix}`,
          barcode: `BC_DOCK_${testSuffix}`,
          zone: "RECEIVING",
          locationType: "RECEIVING",
          isActive: true,
        })
        .returning();
      dockLocationId = dockLoc!.id;

      const [inspLoc] = await db
        .insert(warehouseLocations)
        .values({
          name: `Adv Inspection Bench ${testSuffix}`,
          code: `LOC_INSP_${testSuffix}`,
          barcode: `BC_INSP_${testSuffix}`,
          zone: "INSPECTION",
          locationType: "INSPECTION",
          isActive: true,
        })
        .returning();
      inspectionLocationId = inspLoc!.id;

      // 3. Create Test Users
      const [uInsp] = await db
        .insert(users)
        .values({
          id: `u-adv-insp-${testSuffix}`,
          name: "Adv Inspector Alice",
          email: `adv.inspector.${testSuffix}@txparts.internal`,
          role: ROLES.INSPECTOR,
          status: "ACTIVE",
        })
        .returning();
      inspectorUser = {
        userId: uInsp!.id,
        role: ROLES.INSPECTOR,
        email: uInsp!.email,
        assignedAccountIds: [testAccountId],
        assignedLocationIds: [inspectionLocationId],
      };

      const [uMgr] = await db
        .insert(users)
        .values({
          id: `u-adv-mgr-${testSuffix}`,
          name: "Adv Manager Bob",
          email: `adv.manager.${testSuffix}@txparts.internal`,
          role: ROLES.OPERATIONS_MANAGER,
          status: "ACTIVE",
        })
        .returning();
      managerUser = {
        userId: uMgr!.id,
        role: ROLES.OPERATIONS_MANAGER,
        email: uMgr!.email,
        assignedAccountIds: [testAccountId],
        assignedLocationIds: [dockLocationId, inspectionLocationId],
      };

      const [uRcv] = await db
        .insert(users)
        .values({
          id: `u-adv-rcv-${testSuffix}`,
          name: "Adv Receiver Charlie",
          email: `adv.receiver.${testSuffix}@txparts.internal`,
          role: ROLES.RECEIVING_OPERATOR,
          status: "ACTIVE",
        })
        .returning();
      receivingUser = {
        userId: uRcv!.id,
        role: ROLES.RECEIVING_OPERATOR,
        email: uRcv!.email,
        assignedAccountIds: [testAccountId],
        assignedLocationIds: [dockLocationId],
      };

      const [uShip] = await db
        .insert(users)
        .values({
          id: `u-adv-ship-${testSuffix}`,
          name: "Adv Shipper Dave",
          email: `adv.shipper.${testSuffix}@txparts.internal`,
          role: ROLES.SHIPPING_OPERATOR,
          status: "ACTIVE",
        })
        .returning();
      shippingUser = {
        userId: uShip!.id,
        role: ROLES.SHIPPING_OPERATOR,
        email: uShip!.email,
        assignedAccountIds: [testAccountId],
        assignedLocationIds: [],
      };

      const [uAudit] = await db
        .insert(users)
        .values({
          id: `u-adv-audit-${testSuffix}`,
          name: "Adv Auditor Frank",
          email: `adv.auditor.${testSuffix}@txparts.internal`,
          role: ROLES.VIEWER_AUDITOR,
          status: "ACTIVE",
        })
        .returning();
      auditorUser = {
        userId: uAudit!.id,
        role: ROLES.VIEWER_AUDITOR,
        email: uAudit!.email,
        assignedAccountIds: [testAccountId],
        assignedLocationIds: [],
      };

      const [uEbay] = await db
        .insert(users)
        .values({
          id: `u-adv-ebay-${testSuffix}`,
          name: "Adv eBay Operator Grace",
          email: `adv.ebay.${testSuffix}@txparts.internal`,
          role: ROLES.EBAY_ACCOUNT_OPERATOR,
          status: "ACTIVE",
        })
        .returning();
      ebayOperatorUser = {
        userId: uEbay!.id,
        role: ROLES.EBAY_ACCOUNT_OPERATOR,
        email: uEbay!.email,
        assignedAccountIds: [testAccountId],
        assignedLocationIds: [],
      };

      const [uUnassigned] = await db
        .insert(users)
        .values({
          id: `u-adv-unassigned-${testSuffix}`,
          name: "Adv Unassigned Inspector Eve",
          email: `adv.unassigned.${testSuffix}@txparts.internal`,
          role: ROLES.INSPECTOR,
          status: "ACTIVE",
        })
        .returning();
      unassignedInspector = {
        userId: uUnassigned!.id,
        role: ROLES.INSPECTOR,
        email: uUnassigned!.email,
        assignedAccountIds: ["00000000-0000-0000-0000-000000000000"],
        assignedLocationIds: [],
      };
    } catch (err) {
      console.warn("PostgreSQL not accessible in beforeAll, skipping integration suite:", err);
    }
  });

  afterAll(async () => {
    if (isDbConnected && testAccountId) {
      const rmas = await db
        .select({ id: rmaRecords.id })
        .from(rmaRecords)
        .where(eq(rmaRecords.ebayAccountId, testAccountId));
      const rmaIds = rmas.map((r) => r.id);

      if (rmaIds.length > 0) {
        await db.delete(attachments).where(eq(attachments.uploadedBy, inspectorUser.userId));
        await db.delete(inspectionSessions).where(eq(inspectionSessions.inspectorId, inspectorUser.userId));
        await db.delete(physicalReceivingItems);
        await db.delete(physicalReceivingSessions).where(eq(physicalReceivingSessions.receivedBy, receivingUser.userId));
        await db.delete(inventoryMovementSerializedItems);
        await db.delete(serializedUnits);
        await db.delete(rmaLineItems).where(inArray(rmaLineItems.rmaId, rmaIds));
        await db.delete(rmaStatusHistory).where(inArray(rmaStatusHistory.rmaId, rmaIds));
        await db.delete(rmaRecords).where(eq(rmaRecords.ebayAccountId, testAccountId));
      }

      await pool.query(`DELETE FROM inventory_movement_serialized_items;`);
      await pool.query(`DELETE FROM inventory_movements WHERE actor_id IN ('${receivingUser.userId}', '${managerUser.userId}');`);
      await pool.query(`DELETE FROM inventory_balances WHERE location_id IN ('${dockLocationId}', '${inspectionLocationId}');`);
      await db.delete(warehouseLocations).where(eq(warehouseLocations.id, dockLocationId));
      await db.delete(warehouseLocations).where(eq(warehouseLocations.id, inspectionLocationId));
      await db.delete(ebayAccounts).where(eq(ebayAccounts.id, testAccountId));
      await db.delete(users).where(inArray(users.id, [
        inspectorUser.userId,
        managerUser.userId,
        receivingUser.userId,
        shippingUser.userId,
        auditorUser.userId,
        ebayOperatorUser.userId,
        unassignedInspector.userId,
      ]));
    }
  });

  // Valid checklist payload helper
  function getValidChecklist(category: HardwareCategory): Record<string, unknown> {
    switch (category) {
      case "LCD_ASSEMBLY":
        return {
          touch_digitizer: "FULL_PASS",
          display_type: "OEM_ORIGINAL",
          dead_pixels_count: 0,
          backlight_uniformity: "PERFECT",
          burn_in_retention: "NONE",
          frame_bezel_condition: "INTACT_FLUSH",
          flex_cables_condition: "PRISTINE",
          ic_transfer_programmable: "ORIGINAL_IC_PRESENT",
          true_tone_supported: true,
        };
      case "BATTERY":
        return {
          swelling_check: "FLAT_NORMAL",
          measured_voltage_v: 3.82,
          cycle_count: 42,
          health_capacity_pct: 98,
          bms_flex_status: "ORIGINAL_INTACT",
          authenticity: "OEM_ORIGINAL",
          thermal_damage_present: false,
        };
      case "CHARGING_PORT":
        return {
          connector_type: "USB_C",
          pin_physical_integrity: "CLEAN_INTACT",
          fast_charge_current_a: 2.4,
          data_sync_recognized: true,
          integrated_microphone_test: "PASS_CLEAR",
          antenna_cellular_passthrough: "INTACT_NORMAL",
          headphone_audio_jack: "NOT_APPLICABLE",
        };
      case "CAMERA":
        return {
          camera_module_type: "REAR_MAIN_WIDE",
          autofocus_speed: "FAST_CRISP",
          ois_stabilization: "STABLE_SMOOTH",
          sensor_spots_dust: "CLEAR_NO_SPOTS",
          lens_glass_condition: "PRISTINE",
          zoom_switching_pass: true,
          low_light_noise_pass: true,
        };
      case "SPEAKER":
        return {
          speaker_type: "LOUDSPEAKER_BUZZER",
          audio_clarity: "CRYSTAL_CLEAR",
          measured_impedance_ohms: 7.8,
          max_volume_distortion_free: true,
          protective_mesh_condition: "CLEAN_UNBLOCKED",
          spring_contacts_condition: "PRISTINE_SPRINGY",
        };
      case "FLEX_CABLE":
        return {
          flex_cable_type: "POWER_VOLUME_BUTTONS",
          ribbon_physical_integrity: "PRISTINE_FLEXIBLE",
          tactile_actuation_clicky: "CRISP_CLICKY",
          electrical_continuity_pass: true,
          connector_gold_pins: "CLEAN_INTACT",
          surface_components_intact: true,
          liquid_damage_indicator_red: false,
        };
      case "BACK_GLASS":
        return {
          glass_structural_integrity: "INTACT_NO_CRACKS",
          camera_bezel_frame: "PRE_INSTALLED_PERFECT",
          adhesive_gasket_status: "FACTORY_PRE_APPLIED",
          magsafe_magnetic_ring: "MAGNETS_STRONG_ALIGNED",
          branding_and_finish: "OEM_AUTHENTIC_FINISH",
        };
      case "SMALL_PARTS":
        return {
          small_part_type: "TAPTIC_ENGINE_VIBRATOR",
          functional_actuation: "PASS_STRONG_HAPTIC",
          screw_threads_condition: "CLEAN_UNSTRIPPED",
          structural_alignment_straight: "STRAIGHT_FLAT",
          waterproof_rubber_seal_intact: "INTACT_FLEXIBLE",
        };
      case "COMPLETE_DEVICE":
        return {
          power_boot_status: "BOOTS_NORMAL_OS",
          activation_lock_status: "CLEAN_UNLOCKED",
          carrier_sim_lock: "FACTORY_UNLOCKED",
          display_touch_operational: true,
          cameras_and_flash_operational: true,
          audio_speakers_mics_operational: true,
          wireless_connectivity_pass: true,
          biometric_sensors_pass: "PASS_AUTHENTICATED",
          battery_health_percentage: 95,
          liquid_damage_indicators_clean: true,
        };
    }
  }

  // ============================================================================
  // SUITE 1: PRE-CONDITION BYPASS & LIFECYCLE STATE MACHINE ADVERSARIAL STRESS
  // ============================================================================
  describe("Suite 1: Pre-condition Bypass & Security Perimeter", () => {
    const upstreamNonReceivedStates: RmaStatus[] = [
      "DRAFT",
      "ACCEPTED",
      "AWAITING_SHIPMENT",
      "IN_TRANSIT",
      "DELIVERED_AWAITING_PHYSICAL_RECEIPT",
    ];

    for (const status of upstreamNonReceivedStates) {
      it(`blocks startInspectionSession on upstream RMA status: '${status}'`, async () => {
        if (!isDbConnected) return;

        const intake = await createRma(
          {
            ebayAccountId: testAccountId,
            returnRequestId: `RET-ADV-PRE-${status}-${testSuffix}`,
            orderId: `ORD-ADV-${status}`,
            buyerUsername: `buyer_${status.toLowerCase()}`,
            reasonCategory: "DEFECTIVE",
            initialStatus: status,
            lineItems: [
              {
                sku: `SKU-${status}`,
                title: `Screen ${status}`,
                category: "LCD_ASSEMBLY",
                deviceModel: "iPhone 14",
                expectedQuantity: 1,
              },
            ],
          },
          managerUser
        );

        await expect(
          startInspectionSession(intake.rma.id, inspectorUser)
        ).rejects.toThrow(RmaNotReadyForInspectionError);
      });

      it(`blocks submitInspectionChecklist on upstream RMA status: '${status}'`, async () => {
        if (!isDbConnected) return;

        const intake = await createRma(
          {
            ebayAccountId: testAccountId,
            returnRequestId: `RET-ADV-SUB-${status}-${testSuffix}`,
            orderId: `ORD-ADV-SUB-${status}`,
            buyerUsername: `buyer_sub_${status.toLowerCase()}`,
            reasonCategory: "DEFECTIVE",
            initialStatus: status,
            lineItems: [
              {
                sku: `SKU-SUB-${status}`,
                title: `Battery ${status}`,
                category: "BATTERY",
                deviceModel: "iPhone 13",
                expectedQuantity: 1,
              },
            ],
          },
          managerUser
        );

        await expect(
          submitInspectionChecklist({
            rmaId: intake.rma.id,
            rmaLineItemId: intake.lineItems[0]!.id,
            actor: inspectorUser,
            skuVerified: true,
            modelVerified: true,
            serialImeiVerified: true,
            appearanceGrade: "GRADE_A",
            functionalStatus: "PASS",
            functionalTestPassed: true,
            checklistDetails: getValidChecklist("BATTERY"),
            recommendedDisposition: "RESTOCK",
          })
        ).rejects.toThrow(RmaNotReadyForInspectionError);
      });
    }

    it("blocks inspection on unreceived line item when RMA is RECEIVED (short receipt)", async () => {
      if (!isDbConnected) return;

      const intake = await createRma(
        {
          ebayAccountId: testAccountId,
          returnRequestId: `RET-ADV-SHORT-${testSuffix}`,
          orderId: `ORD-ADV-SHORT`,
          buyerUsername: "buyer_short",
          reasonCategory: "DEFECTIVE",
          initialStatus: "DELIVERED_AWAITING_PHYSICAL_RECEIPT",
          lineItems: [
            {
              sku: "SKU-RCVD-1",
              title: "Received Camera",
              category: "CAMERA",
              deviceModel: "iPhone 14",
              expectedQuantity: 1,
            },
            {
              sku: "SKU-SHORT-2",
              title: "Missing Camera",
              category: "CAMERA",
              deviceModel: "iPhone 14",
              expectedQuantity: 1,
            },
          ],
        },
        managerUser
      );

      // Confirm receiving for Line 1 only (Line 2 has receivedQuantity = 0)
      await confirmPhysicalReceiving({
        rmaId: intake.rma.id,
        actor: receivingUser,
        packageCount: 1,
        packageCondition: "INTACT",
        receivingLocationId: dockLocationId,
        items: [
          { rmaLineItemId: intake.lineItems[0]!.id, quantityReceived: 1 },
          // Line 2 intentionally omitted
        ],
      });

      // Attempting to inspect unreceived Line 2 MUST throw UnreceivedLineItemInspectionError (400)
      await expect(
        submitInspectionChecklist({
          rmaId: intake.rma.id,
          rmaLineItemId: intake.lineItems[1]!.id,
          actor: inspectorUser,
          skuVerified: true,
          modelVerified: true,
          serialImeiVerified: true,
          appearanceGrade: "GRADE_A",
          functionalStatus: "PASS",
          functionalTestPassed: true,
          checklistDetails: getValidChecklist("CAMERA"),
          recommendedDisposition: "RESTOCK",
        })
      ).rejects.toThrow(UnreceivedLineItemInspectionError);
    });

    it("blocks inspection on non-existent RMA ID and line item ID", async () => {
      if (!isDbConnected) return;

      const nonExistentId = "00000000-0000-0000-0000-000000000099";

      await expect(
        startInspectionSession(nonExistentId, inspectorUser)
      ).rejects.toThrow(InspectionEngineError);

      await expect(
        submitInspectionChecklist({
          rmaId: nonExistentId,
          rmaLineItemId: nonExistentId,
          actor: inspectorUser,
          skuVerified: true,
          modelVerified: true,
          serialImeiVerified: true,
          appearanceGrade: "GRADE_A",
          functionalStatus: "PASS",
          functionalTestPassed: true,
          checklistDetails: getValidChecklist("LCD_ASSEMBLY"),
          recommendedDisposition: "RESTOCK",
        })
      ).rejects.toThrow(InspectionEngineError);
    });

    it("blocks cross-RMA line item injection (submitting line item belonging to RMA A against RMA B)", async () => {
      if (!isDbConnected) return;

      const intakeA = await createRma(
        {
          ebayAccountId: testAccountId,
          returnRequestId: `RET-ADV-CROSS-A-${testSuffix}`,
          orderId: `ORD-ADV-CROSS-A`,
          buyerUsername: "buyer_cross_a",
          reasonCategory: "DEFECTIVE",
          initialStatus: "DELIVERED_AWAITING_PHYSICAL_RECEIPT",
          lineItems: [
            {
              sku: "SKU-CROSS-A",
              title: "Speaker A",
              category: "SPEAKER",
              deviceModel: "iPhone 13",
              expectedQuantity: 1,
            },
          ],
        },
        managerUser
      );

      const intakeB = await createRma(
        {
          ebayAccountId: testAccountId,
          returnRequestId: `RET-ADV-CROSS-B-${testSuffix}`,
          orderId: `ORD-ADV-CROSS-B`,
          buyerUsername: "buyer_cross_b",
          reasonCategory: "DEFECTIVE",
          initialStatus: "DELIVERED_AWAITING_PHYSICAL_RECEIPT",
          lineItems: [
            {
              sku: "SKU-CROSS-B",
              title: "Speaker B",
              category: "SPEAKER",
              deviceModel: "iPhone 13",
              expectedQuantity: 1,
            },
          ],
        },
        managerUser
      );

      await confirmPhysicalReceiving({
        rmaId: intakeA.rma.id,
        actor: receivingUser,
        packageCount: 1,
        packageCondition: "INTACT",
        receivingLocationId: dockLocationId,
        items: [{ rmaLineItemId: intakeA.lineItems[0]!.id, quantityReceived: 1 }],
      });

      await confirmPhysicalReceiving({
        rmaId: intakeB.rma.id,
        actor: receivingUser,
        packageCount: 1,
        packageCondition: "INTACT",
        receivingLocationId: dockLocationId,
        items: [{ rmaLineItemId: intakeB.lineItems[0]!.id, quantityReceived: 1 }],
      });

      // Submit Line A against RMA B
      await expect(
        submitInspectionChecklist({
          rmaId: intakeB.rma.id,
          rmaLineItemId: intakeA.lineItems[0]!.id, // From RMA A!
          actor: inspectorUser,
          skuVerified: true,
          modelVerified: true,
          serialImeiVerified: true,
          appearanceGrade: "GRADE_A",
          functionalStatus: "PASS",
          functionalTestPassed: true,
          checklistDetails: getValidChecklist("SPEAKER"),
          recommendedDisposition: "RESTOCK",
        })
      ).rejects.toThrow(InspectionEngineError);
    });

    it("enforces strict role-based authorization: blocks non-inspector roles", async () => {
      if (!isDbConnected) return;

      const intake = await createRma(
        {
          ebayAccountId: testAccountId,
          returnRequestId: `RET-ADV-ROLES-${testSuffix}`,
          orderId: `ORD-ADV-ROLES`,
          buyerUsername: "buyer_roles",
          reasonCategory: "DEFECTIVE",
          initialStatus: "DELIVERED_AWAITING_PHYSICAL_RECEIPT",
          lineItems: [
            {
              sku: "SKU-ROLE-TEST",
              title: "Flex Cable",
              category: "FLEX_CABLE",
              deviceModel: "iPhone 13",
              expectedQuantity: 1,
            },
          ],
        },
        managerUser
      );

      await confirmPhysicalReceiving({
        rmaId: intake.rma.id,
        actor: receivingUser,
        packageCount: 1,
        packageCondition: "INTACT",
        receivingLocationId: dockLocationId,
        items: [{ rmaLineItemId: intake.lineItems[0]!.id, quantityReceived: 1 }],
      });

      // Shipping operator blocked
      await expect(startInspectionSession(intake.rma.id, shippingUser)).rejects.toThrow(ForbiddenError);
      // Receiving operator blocked
      await expect(startInspectionSession(intake.rma.id, receivingUser)).rejects.toThrow(ForbiddenError);
      // Auditor blocked
      await expect(startInspectionSession(intake.rma.id, auditorUser)).rejects.toThrow(ForbiddenError);
      // eBay operator blocked
      await expect(startInspectionSession(intake.rma.id, ebayOperatorUser)).rejects.toThrow(ForbiddenError);
      // Unassigned inspector blocked (account scoping guard)
      await expect(startInspectionSession(intake.rma.id, unassignedInspector)).rejects.toThrow(ForbiddenError);
    });
  });

  // ============================================================================
  // SUITE 2: 15-DIGIT IMEI LUHN MOD-10 MATHEMATICAL ORACLE & FUZZER
  // ============================================================================
  describe("Suite 2: 15-Digit IMEI Luhn Mod-10 Mathematical Oracle & Fuzzer", () => {
    // Known genuine IMEIs
    const genuineImeis = [
      "356938035643809",
      "862991040123454",
      "012345678901237",
      "490154203237518",
      "990000862471838",
    ];

    it("verifies genuine 15-digit IMEIs pass Luhn mod-10 checksum validation", () => {
      for (const imei of genuineImeis) {
        expect(validateLuhnChecksum(imei)).toBe(true);
        const result = validateSerialOrImei(imei);
        expect(result.isValid).toBe(true);
        expect(result.isImei).toBe(true);
        expect(result.error).toBeUndefined();
      }
    });

    it("Luhn Oracle Invariant: For every 14-digit prefix, exactly 1 check digit (0-9) passes and 9 fail", () => {
      const prefixes = [
        "35693803564380",
        "86299104012345",
        "01234567890123",
        "49015420323751",
        "99000086247183",
        "10293847561029",
      ];

      for (const prefix of prefixes) {
        const expectedCheck = calculateLuhnCheckDigit(prefix);
        let passCount = 0;
        let failCount = 0;

        for (let digit = 0; digit <= 9; digit++) {
          const testImei = `${prefix}${digit}`;
          const isValid = validateLuhnChecksum(testImei);
          if (digit === expectedCheck) {
            expect(isValid).toBe(true);
            passCount++;
          } else {
            expect(isValid).toBe(false);
            failCount++;
          }
        }

        expect(passCount).toBe(1);
        expect(failCount).toBe(9);
      }
    });

    it("rejects 15-digit IMEIs with corrupted check digit in submitInspectionChecklist", async () => {
      if (!isDbConnected) return;

      const intake = await createRma(
        {
          ebayAccountId: testAccountId,
          returnRequestId: `RET-ADV-LUHN-FAIL-${testSuffix}`,
          orderId: `ORD-ADV-LUHN-FAIL`,
          buyerUsername: "buyer_luhn_fail",
          reasonCategory: "DEFECTIVE",
          initialStatus: "DELIVERED_AWAITING_PHYSICAL_RECEIPT",
          lineItems: [
            {
              sku: "SKU-DEVICE-LUHN",
              title: "iPhone 14 Pro Max",
              category: "COMPLETE_DEVICE",
              deviceModel: "iPhone 14 Pro Max",
              isSerialized: true,
              expectedQuantity: 1,
            },
          ],
        },
        managerUser
      );

      await confirmPhysicalReceiving({
        rmaId: intake.rma.id,
        actor: receivingUser,
        packageCount: 1,
        packageCondition: "INTACT",
        receivingLocationId: dockLocationId,
        items: [
          {
            rmaLineItemId: intake.lineItems[0]!.id,
            quantityReceived: 1,
            serializedUnits: [{ imei1: "356938035643809" }],
          },
        ],
      });

      // Submitting 15 digits with invalid check digit (356938035643800 vs valid 356938035643809)
      await expect(
        submitInspectionChecklist({
          rmaId: intake.rma.id,
          rmaLineItemId: intake.lineItems[0]!.id,
          actor: inspectorUser,
          skuVerified: true,
          modelVerified: true,
          serialImeiVerified: true,
          imei: "356938035643800", // Check digit 0 instead of 9
          appearanceGrade: "GRADE_A",
          functionalStatus: "PASS",
          functionalTestPassed: true,
          checklistDetails: getValidChecklist("COMPLETE_DEVICE"),
          recommendedDisposition: "RESTOCK",
        })
      ).rejects.toThrow(InvalidImeiError);
    });

    it("accepts genuine 15-digit Luhn IMEI in submitInspectionChecklist and persists to serialized unit", async () => {
      if (!isDbConnected) return;

      const validImei = "356938035643809";

      const intake = await createRma(
        {
          ebayAccountId: testAccountId,
          returnRequestId: `RET-ADV-LUHN-PASS-${testSuffix}`,
          orderId: `ORD-ADV-LUHN-PASS`,
          buyerUsername: "buyer_luhn_pass",
          reasonCategory: "DEFECTIVE",
          initialStatus: "DELIVERED_AWAITING_PHYSICAL_RECEIPT",
          lineItems: [
            {
              sku: "SKU-DEVICE-PASS",
              title: "iPhone 14 Pro Max",
              category: "COMPLETE_DEVICE",
              deviceModel: "iPhone 14 Pro Max",
              isSerialized: true,
              expectedQuantity: 1,
            },
          ],
        },
        managerUser
      );

      await confirmPhysicalReceiving({
        rmaId: intake.rma.id,
        actor: receivingUser,
        packageCount: 1,
        packageCondition: "INTACT",
        receivingLocationId: dockLocationId,
        items: [
          {
            rmaLineItemId: intake.lineItems[0]!.id,
            quantityReceived: 1,
            serializedUnits: [{ imei1: validImei }],
          },
        ],
      });

      const submission = await submitInspectionChecklist({
        rmaId: intake.rma.id,
        rmaLineItemId: intake.lineItems[0]!.id,
        actor: inspectorUser,
        skuVerified: true,
        modelVerified: true,
        serialImeiVerified: true,
        imei: validImei,
        appearanceGrade: "GRADE_A",
        functionalStatus: "PASS",
        functionalTestPassed: true,
        checklistDetails: getValidChecklist("COMPLETE_DEVICE"),
        recommendedDisposition: "RESTOCK",
      });

      expect(submission.session.id).toBeDefined();

      // Verify serialized unit record has updated IMEI and grades
      const [unit] = await db
        .select()
        .from(serializedUnits)
        .where(eq(serializedUnits.rmaLineItemId, intake.lineItems[0]!.id));
      expect(unit).toBeDefined();
      expect(unit!.imei1).toBe(validImei);
      expect(unit!.conditionGrade).toBe("GRADE_A");
    });

    it("boundary test: validateLuhnChecksum rejects non-15-digit lengths and non-numeric strings", () => {
      // 14 digits (missing check digit)
      expect(validateLuhnChecksum("35693803564380")).toBe(false);
      // 16 digits (too long / IMEISV)
      expect(validateLuhnChecksum("3569380356438091")).toBe(false);
      // Non-numeric alphabetic
      expect(validateLuhnChecksum("35693803564380A")).toBe(false);
      expect(validateLuhnChecksum("NOTANIMEI123456")).toBe(false);
      // Punctuation & whitespace
      expect(validateLuhnChecksum("3569-3803-56438-09")).toBe(false);
      expect(validateLuhnChecksum("")).toBe(false);
    });
  });

  // ============================================================================
  // SUITE 3: CATEGORY CHECKLIST SCHEMA VIOLATIONS & FUZZING
  // ============================================================================
  describe("Suite 3: 9 Category Checklist Schema Violations & Fuzzing", () => {
    it("rejects unknown hardware category", () => {
      expect(() =>
        validateCategoryChecklist("UNKNOWN_CAT" as any, {})
      ).toThrow(InspectionChecklistError);
    });

    it("rejects empty object payload for every category (missing mandatory fields)", () => {
      for (const cat of HARDWARE_CATEGORIES) {
        expect(() => validateCategoryChecklist(cat, {})).toThrow(InvalidChecklistDataError);
      }
    });

    it("rejects corrupted / non-object JSON payloads", () => {
      expect(() => validateCategoryChecklist("LCD_ASSEMBLY", null)).toThrow(InvalidChecklistDataError);
      expect(() => validateCategoryChecklist("LCD_ASSEMBLY", "string_payload")).toThrow(InvalidChecklistDataError);
      expect(() => validateCategoryChecklist("LCD_ASSEMBLY", [1, 2, 3])).toThrow(InvalidChecklistDataError);
      expect(() => validateCategoryChecklist("LCD_ASSEMBLY", 12345)).toThrow(InvalidChecklistDataError);
    });

    it("LCD_ASSEMBLY: rejects invalid enum and negative dead pixel counts", () => {
      const valid = getValidChecklist("LCD_ASSEMBLY");

      expect(() =>
        validateCategoryChecklist("LCD_ASSEMBLY", { ...valid, touch_digitizer: "NOT_AN_ENUM" })
      ).toThrow(InvalidChecklistDataError);

      expect(() =>
        validateCategoryChecklist("LCD_ASSEMBLY", { ...valid, dead_pixels_count: -5 })
      ).toThrow(InvalidChecklistDataError);
    });

    it("BATTERY: rejects out-of-bounds voltage, cycle counts, and capacity percentages", () => {
      const valid = getValidChecklist("BATTERY");

      // Voltage > 5.0V (unsafe single cell)
      expect(() =>
        validateCategoryChecklist("BATTERY", { ...valid, measured_voltage_v: 6.5 })
      ).toThrow(InvalidChecklistDataError);

      // Voltage < 0V
      expect(() =>
        validateCategoryChecklist("BATTERY", { ...valid, measured_voltage_v: -1.0 })
      ).toThrow(InvalidChecklistDataError);

      // Negative cycle count
      expect(() =>
        validateCategoryChecklist("BATTERY", { ...valid, cycle_count: -10 })
      ).toThrow(InvalidChecklistDataError);

      // Capacity > 100%
      expect(() =>
        validateCategoryChecklist("BATTERY", { ...valid, health_capacity_pct: 125 })
      ).toThrow(InvalidChecklistDataError);

      // Capacity < 0%
      expect(() =>
        validateCategoryChecklist("BATTERY", { ...valid, health_capacity_pct: -1 })
      ).toThrow(InvalidChecklistDataError);
    });

    it("CHARGING_PORT: rejects negative fast charge current", () => {
      const valid = getValidChecklist("CHARGING_PORT");

      expect(() =>
        validateCategoryChecklist("CHARGING_PORT", { ...valid, fast_charge_current_a: -0.5 })
      ).toThrow(InvalidChecklistDataError);

      expect(() =>
        validateCategoryChecklist("CHARGING_PORT", { ...valid, connector_type: "INVALID_CONNECTOR" })
      ).toThrow(InvalidChecklistDataError);
    });

    it("SPEAKER: rejects negative and out-of-range voice coil impedance", () => {
      const valid = getValidChecklist("SPEAKER");

      // Negative impedance
      expect(() =>
        validateCategoryChecklist("SPEAKER", { ...valid, measured_impedance_ohms: -2.0 })
      ).toThrow(InvalidChecklistDataError);

      // Impedance > 50 ohms (standard smartphone speakers are 4-32 ohms)
      expect(() =>
        validateCategoryChecklist("SPEAKER", { ...valid, measured_impedance_ohms: 75.0 })
      ).toThrow(InvalidChecklistDataError);
    });

    it("COMPLETE_DEVICE: rejects battery health > 100 and missing activation lock status", () => {
      const valid = getValidChecklist("COMPLETE_DEVICE");

      expect(() =>
        validateCategoryChecklist("COMPLETE_DEVICE", { ...valid, battery_health_percentage: 105 })
      ).toThrow(InvalidChecklistDataError);

      const { activation_lock_status, ...missingKey } = valid;
      expect(() =>
        validateCategoryChecklist("COMPLETE_DEVICE", missingKey)
      ).toThrow(InvalidChecklistDataError);
    });
  });

  // ============================================================================
  // SUITE 4: DEFECT PHOTO ATTACHMENT & METADATA REPOSITORY
  // ============================================================================
  describe("Suite 4: Defect Photo Handling & Private S3 Metadata Integrity", () => {
    it("persists defect photos with entityType: 'INSPECTION_SESSION' and category: 'DEFECT_PHOTO'", async () => {
      if (!isDbConnected) return;

      const intake = await createRma(
        {
          ebayAccountId: testAccountId,
          returnRequestId: `RET-ADV-PHOTO-${testSuffix}`,
          orderId: `ORD-ADV-PHOTO`,
          buyerUsername: "buyer_photo",
          reasonCategory: "DEFECTIVE",
          initialStatus: "DELIVERED_AWAITING_PHYSICAL_RECEIPT",
          lineItems: [
            {
              sku: "SKU-GLASS-DEFECT",
              title: "Back Glass Housing",
              category: "BACK_GLASS",
              deviceModel: "iPhone 14",
              expectedQuantity: 1,
            },
          ],
        },
        managerUser
      );

      await confirmPhysicalReceiving({
        rmaId: intake.rma.id,
        actor: receivingUser,
        packageCount: 1,
        packageCondition: "INTACT",
        receivingLocationId: dockLocationId,
        items: [{ rmaLineItemId: intake.lineItems[0]!.id, quantityReceived: 1 }],
      });

      const photoInput = [
        {
          fileName: "shattered_back_corner.jpg",
          fileKey: `inspection/${intake.rma.id}/shattered_corner.jpg`,
          mimeType: "image/jpeg",
          fileSizeBytes: 1048576,
        },
        {
          fileName: "magsafe_ring_peeling.png",
          fileKey: `inspection/${intake.rma.id}/magsafe_peeling.png`,
          mimeType: "image/png",
          fileSizeBytes: 524288,
        },
      ];

      const submission = await submitInspectionChecklist({
        rmaId: intake.rma.id,
        rmaLineItemId: intake.lineItems[0]!.id,
        actor: inspectorUser,
        skuVerified: true,
        modelVerified: true,
        serialImeiVerified: true,
        appearanceGrade: "GRADE_C",
        functionalStatus: "PASS",
        functionalTestPassed: true,
        visibleDamage: ["HAIRLINE_CRACKS", "DEEP_SCRATCH"],
        checklistDetails: getValidChecklist("BACK_GLASS"),
        recommendedDisposition: "REPAIR",
        photoAttachments: photoInput,
      });

      expect(submission.attachments).toHaveLength(2);

      // Verify records in attachments table
      const dbPhotos = await db
        .select()
        .from(attachments)
        .where(
          and(
            eq(attachments.entityType, "INSPECTION_SESSION"),
            eq(attachments.entityId, submission.session.id)
          )
        );

      expect(dbPhotos).toHaveLength(2);
      for (const photo of dbPhotos) {
        expect(photo.entityType).toBe("INSPECTION_SESSION");
        expect(photo.entityId).toBe(submission.session.id);
        expect(photo.category).toBe("DEFECT_PHOTO");
        expect(photo.uploadedBy).toBe(inspectorUser.userId);
        expect(["image/jpeg", "image/png"]).toContain(photo.mimeType);
      }

      // Verify retrieval through getInspectionSessionById
      const sessionDetails = await getInspectionSessionById(submission.session.id, inspectorUser);
      expect(sessionDetails.photos).toHaveLength(2);
      expect(sessionDetails.inspector.id).toBe(inspectorUser.userId);

      // Verify retrieval through getRmaInspectionDetails
      const rmaDetails = await getRmaInspectionDetails(intake.rma.id, inspectorUser);
      expect(rmaDetails.lineItems[0]!.defectPhotos).toHaveLength(2);
    });

    it("submitting checklist without defect photos succeeds with empty attachments", async () => {
      if (!isDbConnected) return;

      const intake = await createRma(
        {
          ebayAccountId: testAccountId,
          returnRequestId: `RET-ADV-NO-PHOTO-${testSuffix}`,
          orderId: `ORD-ADV-NO-PHOTO`,
          buyerUsername: "buyer_nophoto",
          reasonCategory: "DEFECTIVE",
          initialStatus: "DELIVERED_AWAITING_PHYSICAL_RECEIPT",
          lineItems: [
            {
              sku: "SKU-PARTS-1",
              title: "Taptic Engine Vibrator",
              category: "SMALL_PARTS",
              deviceModel: "iPhone 13",
              expectedQuantity: 1,
            },
          ],
        },
        managerUser
      );

      await confirmPhysicalReceiving({
        rmaId: intake.rma.id,
        actor: receivingUser,
        packageCount: 1,
        packageCondition: "INTACT",
        receivingLocationId: dockLocationId,
        items: [{ rmaLineItemId: intake.lineItems[0]!.id, quantityReceived: 1 }],
      });

      const submission = await submitInspectionChecklist({
        rmaId: intake.rma.id,
        rmaLineItemId: intake.lineItems[0]!.id,
        actor: inspectorUser,
        skuVerified: true,
        modelVerified: true,
        serialImeiVerified: true,
        appearanceGrade: "GRADE_A",
        functionalStatus: "PASS",
        functionalTestPassed: true,
        checklistDetails: getValidChecklist("SMALL_PARTS"),
        recommendedDisposition: "RESTOCK",
        photoAttachments: [],
      });

      expect(submission.attachments).toHaveLength(0);
    });
  });

  // ============================================================================
  // SUITE 5: MULTI-LINE COMPLETION LIFECYCLE STATE TRANSITIONS
  // ============================================================================
  describe("Suite 5: Multi-Line Completion Lifecycle State Transitions", () => {
    it("strictly prevents premature transition to AWAITING_DISPOSITION_APPROVAL until ALL lines are inspected", async () => {
      if (!isDbConnected) return;

      // 3 line items
      const intake = await createRma(
        {
          ebayAccountId: testAccountId,
          returnRequestId: `RET-ADV-MULTI3-${testSuffix}`,
          orderId: `ORD-ADV-MULTI3`,
          buyerUsername: "buyer_multi3",
          reasonCategory: "DEFECTIVE",
          initialStatus: "DELIVERED_AWAITING_PHYSICAL_RECEIPT",
          lineItems: [
            {
              sku: "SKU-ML-1",
              title: "iPhone 13 Speaker",
              category: "SPEAKER",
              deviceModel: "iPhone 13",
              expectedQuantity: 1,
            },
            {
              sku: "SKU-ML-2",
              title: "iPhone 13 Port",
              category: "CHARGING_PORT",
              deviceModel: "iPhone 13",
              expectedQuantity: 1,
            },
            {
              sku: "SKU-ML-3",
              title: "iPhone 13 Battery",
              category: "BATTERY",
              deviceModel: "iPhone 13",
              expectedQuantity: 1,
            },
          ],
        },
        managerUser
      );

      await confirmPhysicalReceiving({
        rmaId: intake.rma.id,
        actor: receivingUser,
        packageCount: 1,
        packageCondition: "INTACT",
        receivingLocationId: dockLocationId,
        items: [
          { rmaLineItemId: intake.lineItems[0]!.id, quantityReceived: 1 },
          { rmaLineItemId: intake.lineItems[1]!.id, quantityReceived: 1 },
          { rmaLineItemId: intake.lineItems[2]!.id, quantityReceived: 1 },
        ],
      });

      // 1. Inspect Line 1 -> RMA must remain INSPECTION_IN_PROGRESS
      const r1 = await submitInspectionChecklist({
        rmaId: intake.rma.id,
        rmaLineItemId: intake.lineItems[0]!.id,
        actor: inspectorUser,
        skuVerified: true,
        modelVerified: true,
        serialImeiVerified: true,
        appearanceGrade: "GRADE_A",
        functionalStatus: "PASS",
        functionalTestPassed: true,
        checklistDetails: getValidChecklist("SPEAKER"),
        recommendedDisposition: "RESTOCK",
      });

      expect(r1.allLineItemsInspected).toBe(false);
      expect(r1.rmaStatus).toBe("INSPECTION_IN_PROGRESS");
      expect(r1.totalInspectedItems).toBe(1);

      // Verify DB status
      let [currentRma] = await db.select().from(rmaRecords).where(eq(rmaRecords.id, intake.rma.id));
      expect(currentRma!.status).toBe("INSPECTION_IN_PROGRESS");

      // 2. Inspect Line 2 -> RMA must STILL remain INSPECTION_IN_PROGRESS
      const r2 = await submitInspectionChecklist({
        rmaId: intake.rma.id,
        rmaLineItemId: intake.lineItems[1]!.id,
        actor: inspectorUser,
        skuVerified: true,
        modelVerified: true,
        serialImeiVerified: true,
        appearanceGrade: "GRADE_B",
        functionalStatus: "PASS",
        functionalTestPassed: true,
        checklistDetails: getValidChecklist("CHARGING_PORT"),
        recommendedDisposition: "RELIST",
      });

      expect(r2.allLineItemsInspected).toBe(false);
      expect(r2.rmaStatus).toBe("INSPECTION_IN_PROGRESS");
      expect(r2.totalInspectedItems).toBe(2);

      [currentRma] = await db.select().from(rmaRecords).where(eq(rmaRecords.id, intake.rma.id));
      expect(currentRma!.status).toBe("INSPECTION_IN_PROGRESS");

      // 3. Inspect Line 3 -> RMA MUST now advance to AWAITING_DISPOSITION_APPROVAL
      const r3 = await submitInspectionChecklist({
        rmaId: intake.rma.id,
        rmaLineItemId: intake.lineItems[2]!.id,
        actor: inspectorUser,
        skuVerified: true,
        modelVerified: true,
        serialImeiVerified: true,
        appearanceGrade: "GRADE_A",
        functionalStatus: "PASS",
        functionalTestPassed: true,
        checklistDetails: getValidChecklist("BATTERY"),
        recommendedDisposition: "RESTOCK",
      });

      expect(r3.allLineItemsInspected).toBe(true);
      expect(r3.rmaStatus).toBe("AWAITING_DISPOSITION_APPROVAL");
      expect(r3.totalInspectedItems).toBe(3);

      [currentRma] = await db.select().from(rmaRecords).where(eq(rmaRecords.id, intake.rma.id));
      expect(currentRma!.status).toBe("AWAITING_DISPOSITION_APPROVAL");
    });

    it("respects autoAdvanceRma: false flag when all lines are inspected", async () => {
      if (!isDbConnected) return;

      const intake = await createRma(
        {
          ebayAccountId: testAccountId,
          returnRequestId: `RET-ADV-NO-ADVANCE-${testSuffix}`,
          orderId: `ORD-ADV-NO-ADVANCE`,
          buyerUsername: "buyer_noadv",
          reasonCategory: "DEFECTIVE",
          initialStatus: "DELIVERED_AWAITING_PHYSICAL_RECEIPT",
          lineItems: [
            {
              sku: "SKU-NOADV-1",
              title: "Single Item",
              category: "SPEAKER",
              deviceModel: "iPhone 13",
              expectedQuantity: 1,
            },
          ],
        },
        managerUser
      );

      await confirmPhysicalReceiving({
        rmaId: intake.rma.id,
        actor: receivingUser,
        packageCount: 1,
        packageCondition: "INTACT",
        receivingLocationId: dockLocationId,
        items: [{ rmaLineItemId: intake.lineItems[0]!.id, quantityReceived: 1 }],
      });

      const res = await submitInspectionChecklist({
        rmaId: intake.rma.id,
        rmaLineItemId: intake.lineItems[0]!.id,
        actor: inspectorUser,
        skuVerified: true,
        modelVerified: true,
        serialImeiVerified: true,
        appearanceGrade: "GRADE_A",
        functionalStatus: "PASS",
        functionalTestPassed: true,
        checklistDetails: getValidChecklist("SPEAKER"),
        recommendedDisposition: "RESTOCK",
        autoAdvanceRma: false, // Explicitly suppress transition
      });

      expect(res.allLineItemsInspected).toBe(true);
      // Status remains INSPECTION_IN_PROGRESS because autoAdvanceRma = false
      expect(res.rmaStatus).toBe("INSPECTION_IN_PROGRESS");

      const [rma] = await db.select().from(rmaRecords).where(eq(rmaRecords.id, intake.rma.id));
      expect(rma!.status).toBe("INSPECTION_IN_PROGRESS");
    });
  });

  // ============================================================================
  // SUITE 6: DOWNSTREAM SEPARATION OF DUTIES (SoD) GUARANTEES
  // ============================================================================
  describe("Suite 6: Downstream Separation of Duties (SoD) Immutability", () => {
    it("guarantees the physical inspector cannot self-approve split disposition", async () => {
      if (!isDbConnected) return;

      // The inspector who submitted the inspection session is inspectorUser.userId
      expect(() =>
        assertInspectorCannotApprove({
          inspectorId: inspectorUser.userId,
          approverId: inspectorUser.userId,
          rmaNumber: "RMA-2026-000042",
        })
      ).toThrow(SoDViolationError);

      // Separate manager approval succeeds
      expect(() =>
        assertInspectorCannotApprove({
          inspectorId: inspectorUser.userId,
          approverId: managerUser.userId,
          rmaNumber: "RMA-2026-000042",
        })
      ).not.toThrow();
    });
  });
});
