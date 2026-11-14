import { describe, it, expect } from "vitest";
import {
  HARDWARE_CATEGORIES,
  CATEGORY_CHECKLIST_DEFINITIONS,
  validateCategoryChecklist,
  validateSerialOrImei,
  computeSuggestedInspectionOutcome,
  InvalidChecklistDataError,
  InvalidImeiError,
  type HardwareCategory,
} from "@/lib/inspection/checklists";
import {
  RmaNotReadyForInspectionError,
  UnreceivedLineItemInspectionError,
} from "@/lib/inspection/engine";
import { ROLE_PERMISSIONS } from "@/lib/rbac/permissions";
import { PERMISSIONS, ROLES } from "@/lib/rbac/roles";

describe("F26 & F27: Multi-Criteria & 9 Category-Specific Inspection Checklists Unit Suite", () => {
  describe("1. Category Definitions Integrity", () => {
    it("defines all 9 hardware categories without missing keys", () => {
      expect(HARDWARE_CATEGORIES).toHaveLength(9);
      for (const cat of HARDWARE_CATEGORIES) {
        expect(CATEGORY_CHECKLIST_DEFINITIONS[cat]).toBeDefined();
        expect(CATEGORY_CHECKLIST_DEFINITIONS[cat].category).toBe(cat);
        expect(CATEGORY_CHECKLIST_DEFINITIONS[cat].categoryLabel.length).toBeGreaterThan(0);
        expect(CATEGORY_CHECKLIST_DEFINITIONS[cat].questions.length).toBeGreaterThanOrEqual(4);
      }
    });

    it("ensures every question has a unique ID, valid type, and required flag", () => {
      for (const cat of HARDWARE_CATEGORIES) {
        const def = CATEGORY_CHECKLIST_DEFINITIONS[cat];
        const ids = new Set<string>();
        for (const q of def.questions) {
          expect(ids.has(q.id)).toBe(false);
          ids.add(q.id);
          expect(["BOOLEAN", "SELECT", "MULTI_SELECT", "NUMBER", "TEXT"]).toContain(q.type);
          expect(typeof q.required).toBe("boolean");
          if (q.type === "SELECT") {
            expect(Array.isArray(q.options)).toBe(true);
            expect(q.options!.length).toBeGreaterThanOrEqual(2);
          }
        }
      }
    });
  });

  describe("2. Category Checklist Validation (Zod Schemas)", () => {
    it("validates a valid LCD Assembly checklist payload", () => {
      const validLcd = {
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

      const result = validateCategoryChecklist("LCD_ASSEMBLY", validLcd);
      expect(result).toEqual(validLcd);
    });

    it("rejects an LCD Assembly checklist with invalid enum value", () => {
      const invalidLcd = {
        touch_digitizer: "NOT_AN_ENUM",
        display_type: "OEM_ORIGINAL",
        dead_pixels_count: 0,
        backlight_uniformity: "PERFECT",
        burn_in_retention: "NONE",
        frame_bezel_condition: "INTACT_FLUSH",
        flex_cables_condition: "PRISTINE",
        ic_transfer_programmable: "ORIGINAL_IC_PRESENT",
        true_tone_supported: true,
      };

      expect(() => validateCategoryChecklist("LCD_ASSEMBLY", invalidLcd)).toThrow(
        InvalidChecklistDataError
      );
    });

    it("rejects an LCD Assembly checklist missing required fields", () => {
      const missingFields = {
        touch_digitizer: "FULL_PASS",
        display_type: "OEM_ORIGINAL",
      };

      expect(() => validateCategoryChecklist("LCD_ASSEMBLY", missingFields)).toThrow(
        InvalidChecklistDataError
      );
    });

    it("validates a valid Battery checklist payload", () => {
      const validBattery = {
        swelling_check: "FLAT_NORMAL",
        measured_voltage_v: 3.82,
        cycle_count: 42,
        health_capacity_pct: 98,
        bms_flex_status: "ORIGINAL_INTACT",
        authenticity: "OEM_ORIGINAL",
        thermal_damage_present: false,
      };

      const result = validateCategoryChecklist("BATTERY", validBattery);
      expect(result).toEqual(validBattery);
    });

    it("rejects Battery with out-of-bounds voltage or cycle count", () => {
      const invalidBattery = {
        swelling_check: "FLAT_NORMAL",
        measured_voltage_v: 8.5, // Voltage over 5V is invalid for single cell
        cycle_count: -1,
        health_capacity_pct: 98,
        bms_flex_status: "ORIGINAL_INTACT",
        authenticity: "OEM_ORIGINAL",
        thermal_damage_present: false,
      };

      expect(() => validateCategoryChecklist("BATTERY", invalidBattery)).toThrow(
        InvalidChecklistDataError
      );
    });

    it("validates a valid Charging Port checklist payload", () => {
      const validPort = {
        connector_type: "USB_C",
        pin_physical_integrity: "CLEAN_INTACT",
        fast_charge_current_a: 2.4,
        data_sync_recognized: true,
        integrated_microphone_test: "PASS_CLEAR",
        antenna_cellular_passthrough: "INTACT_NORMAL",
        headphone_audio_jack: "NOT_APPLICABLE",
      };

      const result = validateCategoryChecklist("CHARGING_PORT", validPort);
      expect(result).toEqual(validPort);
    });

    it("validates a valid Camera checklist payload", () => {
      const validCamera = {
        camera_module_type: "REAR_MAIN_WIDE",
        autofocus_speed: "FAST_CRISP",
        ois_stabilization: "STABLE_SMOOTH",
        sensor_spots_dust: "CLEAR_NO_SPOTS",
        lens_glass_condition: "PRISTINE",
        zoom_switching_pass: true,
        low_light_noise_pass: true,
      };

      const result = validateCategoryChecklist("CAMERA", validCamera);
      expect(result).toEqual(validCamera);
    });

    it("validates a valid Speaker checklist payload", () => {
      const validSpeaker = {
        speaker_type: "LOUDSPEAKER_BUZZER",
        audio_clarity: "CRYSTAL_CLEAR",
        measured_impedance_ohms: 7.8,
        max_volume_distortion_free: true,
        protective_mesh_condition: "CLEAN_UNBLOCKED",
        spring_contacts_condition: "PRISTINE_SPRINGY",
      };

      const result = validateCategoryChecklist("SPEAKER", validSpeaker);
      expect(result).toEqual(validSpeaker);
    });

    it("validates a valid Flex Cable checklist payload", () => {
      const validFlex = {
        flex_cable_type: "POWER_VOLUME_BUTTONS",
        ribbon_physical_integrity: "PRISTINE_FLEXIBLE",
        tactile_actuation_clicky: "CRISP_CLICKY",
        electrical_continuity_pass: true,
        connector_gold_pins: "CLEAN_INTACT",
        surface_components_intact: true,
        liquid_damage_indicator_red: false,
      };

      const result = validateCategoryChecklist("FLEX_CABLE", validFlex);
      expect(result).toEqual(validFlex);
    });

    it("validates a valid Back Glass checklist payload", () => {
      const validBackGlass = {
        glass_structural_integrity: "INTACT_NO_CRACKS",
        camera_bezel_frame: "PRE_INSTALLED_PERFECT",
        adhesive_gasket_status: "FACTORY_PRE_APPLIED",
        magsafe_magnetic_ring: "MAGNETS_STRONG_ALIGNED",
        branding_and_finish: "OEM_AUTHENTIC_FINISH",
      };

      const result = validateCategoryChecklist("BACK_GLASS", validBackGlass);
      expect(result).toEqual(validBackGlass);
    });

    it("validates a valid Small Parts checklist payload", () => {
      const validPart = {
        small_part_type: "TAPTIC_ENGINE_VIBRATOR",
        functional_actuation: "PASS_STRONG_HAPTIC",
        screw_threads_condition: "CLEAN_UNSTRIPPED",
        structural_alignment_straight: "STRAIGHT_FLAT",
        waterproof_rubber_seal_intact: "INTACT_FLEXIBLE",
      };

      const result = validateCategoryChecklist("SMALL_PARTS", validPart);
      expect(result).toEqual(validPart);
    });

    it("validates a valid Complete Device checklist payload", () => {
      const validDevice = {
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

      const result = validateCategoryChecklist("COMPLETE_DEVICE", validDevice);
      expect(result).toEqual(validDevice);
    });
  });

  describe("3. Serial Number & 15-Digit IMEI Luhn Validation", () => {
    it("validates a genuine 15-digit IMEI passing Luhn checksum", () => {
      const validImei = "356938035643809";
      const check = validateSerialOrImei(validImei);
      expect(check.isValid).toBe(true);
      expect(check.isImei).toBe(true);
      expect(check.cleaned).toBe(validImei);
    });

    it("rejects an invalid 15-digit IMEI that fails Luhn checksum", () => {
      const invalidImei = "356938035643800"; // Corrupted check digit (should be 9)
      const check = validateSerialOrImei(invalidImei);
      expect(check.isValid).toBe(false);
      expect(check.isImei).toBe(true);
      expect(check.error).toBeDefined();
    });

    it("validates non-IMEI alphanumeric serial numbers", () => {
      const validSerial = "F17D90PQK0MN";
      const check = validateSerialOrImei(validSerial);
      expect(check.isValid).toBe(true);
      expect(check.isImei).toBe(false);
      expect(check.cleaned).toBe(validSerial);
    });

    it("handles empty / undefined serial safely", () => {
      const emptyCheck = validateSerialOrImei("");
      expect(emptyCheck.isValid).toBe(true);
      expect(emptyCheck.cleaned).toBe("");
    });
  });

  describe("4. Automated Grading & Suggested Disposition Engine", () => {
    it("suggests RESTOCK and GRADE_A for flawless hardware", () => {
      const outcome = computeSuggestedInspectionOutcome(
        "LCD_ASSEMBLY",
        {
          skuVerified: true,
          modelVerified: true,
          serialImeiVerified: true,
          visibleDamage: [],
          missingAccessories: [],
        },
        {
          touch_digitizer: "FULL_PASS",
          display_type: "OEM_ORIGINAL",
          dead_pixels_count: 0,
          backlight_uniformity: "PERFECT",
          burn_in_retention: "NONE",
          frame_bezel_condition: "INTACT_FLUSH",
          flex_cables_condition: "PRISTINE",
          ic_transfer_programmable: "ORIGINAL_IC_PRESENT",
          true_tone_supported: true,
        }
      );

      expect(outcome.suggestedAppearanceGrade).toBe("GRADE_A");
      expect(outcome.suggestedFunctionalStatus).toBe("PASS");
      expect(outcome.suggestedFunctionalTestPassed).toBe(true);
      expect(outcome.suggestedDisposition).toBe("RESTOCK");
      expect(outcome.criticalFlags).toHaveLength(0);
    });

    it("flags hazardous battery swelling for immediate SCRAP", () => {
      const outcome = computeSuggestedInspectionOutcome(
        "BATTERY",
        {
          skuVerified: true,
          modelVerified: true,
          serialImeiVerified: true,
          visibleDamage: ["SWOLLEN_CELL"],
        },
        {
          swelling_check: "DANGEROUSLY_SWOLLEN",
          measured_voltage_v: 3.2,
          cycle_count: 850,
          health_capacity_pct: 68,
          bms_flex_status: "ORIGINAL_INTACT",
          authenticity: "OEM_ORIGINAL",
          thermal_damage_present: true,
        }
      );

      expect(outcome.suggestedAppearanceGrade).toBe("DEFECTIVE");
      expect(outcome.suggestedFunctionalStatus).toBe("FAIL");
      expect(outcome.suggestedFunctionalTestPassed).toBe(false);
      expect(outcome.suggestedDisposition).toBe("SCRAP");
      expect(outcome.criticalFlags).toContain("HAZARDOUS_BATTERY_SWELLING");
    });

    it("routes iCloud/FRP locked complete devices to HOLD", () => {
      const outcome = computeSuggestedInspectionOutcome(
        "COMPLETE_DEVICE",
        {
          skuVerified: true,
          modelVerified: true,
          serialImeiVerified: true,
        },
        {
          power_boot_status: "BOOTS_NORMAL_OS",
          activation_lock_status: "ICLOUD_LOCKED",
          carrier_sim_lock: "FACTORY_UNLOCKED",
          display_touch_operational: true,
          cameras_and_flash_operational: true,
          audio_speakers_mics_operational: true,
          wireless_connectivity_pass: true,
          biometric_sensors_pass: "PASS_AUTHENTICATED",
          battery_health_percentage: 92,
          liquid_damage_indicators_clean: true,
        }
      );

      expect(outcome.suggestedDisposition).toBe("HOLD");
      expect(outcome.criticalFlags).toContain("ACTIVATION_LOCKED");
    });

    it("suggests RELIST and GRADE_B for minor cosmetic scratches with passing functionality", () => {
      const outcome = computeSuggestedInspectionOutcome(
        "BACK_GLASS",
        {
          skuVerified: true,
          modelVerified: true,
          serialImeiVerified: true,
          visibleDamage: ["MICRO_SCRATCHES"],
        },
        {
          glass_structural_integrity: "INTACT_NO_CRACKS",
          camera_bezel_frame: "PRE_INSTALLED_PERFECT",
          adhesive_gasket_status: "FACTORY_PRE_APPLIED",
          magsafe_magnetic_ring: "MAGNETS_STRONG_ALIGNED",
          branding_and_finish: "OEM_AUTHENTIC_FINISH",
        }
      );

      expect(outcome.suggestedAppearanceGrade).toBe("GRADE_B");
      expect(outcome.suggestedFunctionalStatus).toBe("PASS");
      expect(outcome.suggestedDisposition).toBe("RELIST");
    });

    it("suggests RETURN_TO_VENDOR when defect is present and item has vendor warranty", () => {
      const outcome = computeSuggestedInspectionOutcome(
        "CAMERA",
        {
          skuVerified: true,
          modelVerified: true,
          serialImeiVerified: true,
          vendorWarrantyEligible: true,
        },
        {
          camera_module_type: "REAR_MAIN_WIDE",
          autofocus_speed: "BLURRY_FROZEN",
          ois_stabilization: "VIBRATING_SHUDDER",
          sensor_spots_dust: "CLEAR_NO_SPOTS",
          lens_glass_condition: "PRISTINE",
          zoom_switching_pass: false,
          low_light_noise_pass: false,
        }
      );

      expect(outcome.suggestedFunctionalStatus).toBe("FAIL");
      expect(outcome.suggestedDisposition).toBe("RETURN_TO_VENDOR");
      expect(outcome.criticalFlags).toContain("CAMERA_HARDWARE_FAILURE");
    });
  });

  describe("5. Role Permissions for Inspection Execution", () => {
    it("confirms INSPECTOR, OPERATIONS_MANAGER, and SUPER_ADMIN have INSPECTION_EXECUTE permission", () => {
      expect(ROLE_PERMISSIONS.INSPECTOR.has(PERMISSIONS.INSPECTION_EXECUTE)).toBe(true);
      expect(ROLE_PERMISSIONS.OPERATIONS_MANAGER.has(PERMISSIONS.INSPECTION_EXECUTE)).toBe(true);
      expect(ROLE_PERMISSIONS.SUPER_ADMIN.has(PERMISSIONS.INSPECTION_EXECUTE)).toBe(true);
    });

    it("confirms unauthorized roles do NOT possess INSPECTION_EXECUTE permission", () => {
      expect(ROLE_PERMISSIONS.RECEIVING_OPERATOR.has(PERMISSIONS.INSPECTION_EXECUTE)).toBe(false);
      expect(ROLE_PERMISSIONS.SHIPPING_OPERATOR.has(PERMISSIONS.INSPECTION_EXECUTE)).toBe(false);
      expect(ROLE_PERMISSIONS.VIEWER_AUDITOR.has(PERMISSIONS.INSPECTION_EXECUTE)).toBe(false);
      expect(ROLE_PERMISSIONS.EBAY_ACCOUNT_OPERATOR.has(PERMISSIONS.INSPECTION_EXECUTE)).toBe(false);
    });
  });

  describe("6. Error Classes Status Codes & Contracts", () => {
    it("verifies RmaNotReadyForInspectionError has 422 status code", () => {
      const err = new RmaNotReadyForInspectionError("DELIVERED_AWAITING_PHYSICAL_RECEIPT", "RMA-2026-000001");
      expect(err.statusCode).toBe(422);
      expect(err.code).toBe("RMA_NOT_RECEIVED_FOR_INSPECTION");
      expect(err.message).toContain("Pre-condition Violation");
    });

    it("verifies UnreceivedLineItemInspectionError has 400 status code", () => {
      const err = new UnreceivedLineItemInspectionError("line-1", "IP13-LCD");
      expect(err.statusCode).toBe(400);
      expect(err.code).toBe("UNRECEIVED_LINE_ITEM_INSPECTION");
    });

    it("verifies InvalidImeiError has 422 status code", () => {
      const err = new InvalidImeiError("356938035643800");
      expect(err.statusCode).toBe(422);
      expect(err.code).toBe("INVALID_IMEI_CHECKSUM");
    });
  });
});
