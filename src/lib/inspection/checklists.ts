/**
 * Multi-Criteria Hardware Inspection Checklists & 9 Category-Specific Definitions
 *
 * Implements F26 & F27:
 * - General Multi-Criteria Inspection:
 *   - SKU verification
 *   - Device model & variant verification
 *   - Serial number & 15-digit IMEI Luhn mod-10 validation
 *   - Appearance & Cosmetic grading (GRADE_A, GRADE_B, GRADE_C, DEFECTIVE, UNTESTED)
 *   - Functional status triage (PASS, FAIL, PARTIAL_FAIL, UNTESTED)
 *   - Visible damage taxonomy & photo defect logging
 *   - Missing accessories tracking
 *   - Inspector recommended disposition routing
 * - 9 Domain Hardware Category Checklists:
 *   1. LCD Assemblies (touch digitizer, backlight, burn-in, dead pixels, frame separation, IC transfer, True Tone)
 *   2. Batteries (swelling/puffiness hazard, voltage, cycle count, capacity health %, BMS flex, OEM authenticity)
 *   3. Charging Ports (connector pins, fast charge current draw, data sync, microphone, antenna pass-through)
 *   4. Cameras (autofocus speed, OIS stabilization rattle, sensor black spots, lens glass, zoom switching)
 *   5. Speakers (audio distortion/crackling, voice coil impedance in Ohms, max volume test, mesh condition)
 *   6. Flex Cables (electrical continuity, tactile button actuation, micro-tears/creases, gold pins, LCI water indicator)
 *   7. Back Glass (structural cracks, camera frame alignment, adhesive residue, OEM markings, MagSafe ring)
 *   8. Small Parts (haptic engine vibration resonance, screw threads stripped, structural warping, rubber gaskets)
 *   9. Complete Devices (power/boot, activation locks: iCloud/FRP/MDM, carrier lock, screen, cameras, audio, biometrics)
 * - Automated grading calculation & recommendation engine
 * - Zod schema validation for strict payload validation
 */

import { z } from "zod";
import { validateLuhnChecksum } from "@/lib/scanner/barcode";

// ==============================================================================
// 1. DOMAIN ENUMS & TYPES
// ==============================================================================

export type HardwareCategory =
  | "LCD_ASSEMBLY"
  | "BATTERY"
  | "CHARGING_PORT"
  | "CAMERA"
  | "SPEAKER"
  | "FLEX_CABLE"
  | "BACK_GLASS"
  | "SMALL_PARTS"
  | "COMPLETE_DEVICE";

export const HARDWARE_CATEGORIES: HardwareCategory[] = [
  "LCD_ASSEMBLY",
  "BATTERY",
  "CHARGING_PORT",
  "CAMERA",
  "SPEAKER",
  "FLEX_CABLE",
  "BACK_GLASS",
  "SMALL_PARTS",
  "COMPLETE_DEVICE",
];

export type CosmeticGrade =
  | "GRADE_A"
  | "GRADE_B"
  | "GRADE_C"
  | "DEFECTIVE"
  | "UNTESTED";

export const COSMETIC_GRADES: CosmeticGrade[] = [
  "GRADE_A",
  "GRADE_B",
  "GRADE_C",
  "DEFECTIVE",
  "UNTESTED",
];

export type FunctionalStatus =
  | "PASS"
  | "FAIL"
  | "PARTIAL_FAIL"
  | "UNTESTED";

export const FUNCTIONAL_STATUSES: FunctionalStatus[] = [
  "PASS",
  "FAIL",
  "PARTIAL_FAIL",
  "UNTESTED",
];

export type DispositionChannel =
  | "RESTOCK"
  | "RELIST"
  | "RETURN_TO_VENDOR"
  | "REPAIR"
  | "SCRAP"
  | "HOLD";

export const DISPOSITION_CHANNELS: DispositionChannel[] = [
  "RESTOCK",
  "RELIST",
  "RETURN_TO_VENDOR",
  "REPAIR",
  "SCRAP",
  "HOLD",
];

// ==============================================================================
// 2. ERROR CLASSES
// ==============================================================================

export class InspectionChecklistError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(message: string, statusCode = 400, code = "CHECKLIST_ERROR") {
    super(message);
    this.name = "InspectionChecklistError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

export class InvalidChecklistDataError extends InspectionChecklistError {
  public readonly category: HardwareCategory;
  public readonly validationErrors: z.ZodIssue[];

  constructor(category: HardwareCategory, errors: z.ZodIssue[]) {
    const errorDetails = errors
      .map((e) => `${e.path.join(".") || "root"}: ${e.message}`)
      .join("; ");
    super(
      `Checklist validation failed for category '${category}': ${errorDetails}`,
      400,
      "INVALID_CHECKLIST_DATA"
    );
    this.name = "InvalidChecklistDataError";
    this.category = category;
    this.validationErrors = errors;
  }
}

export class InvalidImeiError extends InspectionChecklistError {
  constructor(imei: string) {
    super(
      `IMEI '${imei}' failed 15-digit Luhn mod-10 checksum validation.`,
      422,
      "INVALID_IMEI_CHECKSUM"
    );
    this.name = "InvalidImeiError";
  }
}

// ==============================================================================
// 3. TAXONOMY OPTIONS: VISIBLE DAMAGE & MISSING ACCESSORIES
// ==============================================================================

export const VISIBLE_DAMAGE_OPTIONS = [
  { value: "CRACKED_GLASS", label: "Cracked / Shattered Glass", severity: "HIGH" },
  { value: "DEEP_SCRATCHES", label: "Deep Scratches (> 1mm)", severity: "MEDIUM" },
  { value: "MICRO_SCRATCHES", label: "Light Surface Micro-Scratches", severity: "LOW" },
  { value: "DENTED_CHASSIS", label: "Dented / Deformed Housing", severity: "MEDIUM" },
  { value: "BENT_FRAME", label: "Bent / Warped Frame", severity: "HIGH" },
  { value: "SWOLLEN_CELL", label: "Swollen / Puffy Battery Cell", severity: "CRITICAL" },
  { value: "PUNCTURED_CASING", label: "Punctured / Ruptured Enclosure", severity: "CRITICAL" },
  { value: "LIQUID_INGRESS", label: "Liquid Ingress / LCI Tripped Red", severity: "HIGH" },
  { value: "CORRODED_PINS", label: "Corroded / Oxidized Pins", severity: "HIGH" },
  { value: "BURNT_TRACE", label: "Burnt Pins / Scorched Traces", severity: "CRITICAL" },
  { value: "TORN_FLEX", label: "Torn Ribbon / Flex Cable", severity: "CRITICAL" },
  { value: "SEPARATED_FRAME", label: "Separated / Lifting Bezel Frame", severity: "MEDIUM" },
] as const;

export const MISSING_ACCESSORY_OPTIONS = [
  { value: "ORIGINAL_BOX", label: "Original Box / Retail Packaging" },
  { value: "PROTECTIVE_FILM", label: "Screen / Lens Protective Film" },
  { value: "MOUNTING_BRACKET", label: "Mounting Bracket / Plate" },
  { value: "ADHESIVE_STRIPS", label: "Pre-cut Adhesive Strips / Tape" },
  { value: "INTERNAL_SCREWS", label: "Internal Screws / Fasteners" },
  { value: "SIM_TRAY", label: "SIM Card Tray" },
  { value: "STYLUS_PEN", label: "Stylus / S-Pen" },
  { value: "CAMERA_LENS_BEZEL", label: "Camera Bezel / Frame" },
  { value: "GROUNDING_CLIPS", label: "Grounding Clips / EM Shielding" },
  { value: "SEALING_GASKET", label: "Waterproof Sealing Gasket" },
] as const;

// ==============================================================================
// 4. CHECKLIST QUESTION METADATA DEFINITIONS
// ==============================================================================

export type QuestionInputType =
  | "BOOLEAN"
  | "SELECT"
  | "MULTI_SELECT"
  | "NUMBER"
  | "TEXT";

export interface ChecklistQuestionOption {
  value: string;
  label: string;
  indicatesDefect?: boolean;
  severity?: "NONE" | "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
}

export interface ChecklistQuestion {
  id: string;
  label: string;
  description: string;
  type: QuestionInputType;
  required: boolean;
  unit?: string;
  min?: number;
  max?: number;
  options?: ChecklistQuestionOption[];
  criticalDefectValues?: string[];
}

export interface CategoryChecklistDefinition {
  category: HardwareCategory;
  categoryLabel: string;
  description: string;
  questions: ChecklistQuestion[];
}

export const CATEGORY_CHECKLIST_DEFINITIONS: Record<
  HardwareCategory,
  CategoryChecklistDefinition
> = {
  // 1. LCD Assemblies
  LCD_ASSEMBLY: {
    category: "LCD_ASSEMBLY",
    categoryLabel: "LCD & Display Assemblies",
    description: "Inspection checklist for screen panels, digitizers, touch sensors, and flex cables.",
    questions: [
      {
        id: "touch_digitizer",
        label: "Touch / Digitizer Functionality",
        description: "Test touch response across entire panel grid including corners.",
        type: "SELECT",
        required: true,
        options: [
          { value: "FULL_PASS", label: "Full Pass — Responsive & Accurate", severity: "NONE" },
          { value: "GHOST_TOUCH", label: "Ghost Touch / Phantom Clicks", indicatesDefect: true, severity: "HIGH" },
          { value: "DEAD_ZONES", label: "Partial Dead Zones / Non-responsive Areas", indicatesDefect: true, severity: "HIGH" },
          { value: "UNRESPONSIVE", label: "Completely Unresponsive", indicatesDefect: true, severity: "CRITICAL" },
        ],
        criticalDefectValues: ["GHOST_TOUCH", "DEAD_ZONES", "UNRESPONSIVE"],
      },
      {
        id: "display_type",
        label: "Display Assembly Type",
        description: "Verify display manufacturing grade and panel origin.",
        type: "SELECT",
        required: true,
        options: [
          { value: "OEM_ORIGINAL", label: "OEM Original" },
          { value: "OEM_REFURBISHED", label: "OEM Refurbished (Original Panel, Re-glassed)" },
          { value: "AFTERMARKET_HARD_OLED", label: "Aftermarket Hard OLED" },
          { value: "AFTERMARKET_SOFT_OLED", label: "Aftermarket Soft OLED" },
          { value: "AFTERMARKET_INCELL_LCD", label: "Aftermarket Incell LCD" },
        ],
      },
      {
        id: "dead_pixels_count",
        label: "Dead / Stuck Pixels Count",
        description: "Total dead, dark, or brightly stuck subpixels detected on white/black screens.",
        type: "NUMBER",
        required: true,
        min: 0,
        max: 50,
      },
      {
        id: "backlight_uniformity",
        label: "Backlight & Screen Uniformity",
        description: "Check for backlight bleed, vertical lines, or localized pressure spots.",
        type: "SELECT",
        required: true,
        options: [
          { value: "PERFECT", label: "Uniform Backlight / No Bleed", severity: "NONE" },
          { value: "LIGHT_BLEED", label: "Minor Edge Backlight Bleed", indicatesDefect: true, severity: "LOW" },
          { value: "PRESSURE_SPOTS", label: "White Pressure Spots / Bruising", indicatesDefect: true, severity: "MEDIUM" },
          { value: "LINES_ON_SCREEN", label: "Vertical / Horizontal Colored Lines", indicatesDefect: true, severity: "CRITICAL" },
          { value: "BLACK_SPOTS_INK", label: "Internal OLED Inking / Black Bleed Spots", indicatesDefect: true, severity: "CRITICAL" },
        ],
        criticalDefectValues: ["LINES_ON_SCREEN", "BLACK_SPOTS_INK"],
      },
      {
        id: "burn_in_retention",
        label: "Burn-in & Image Retention",
        description: "Examine static image ghosting against uniform gray background.",
        type: "SELECT",
        required: true,
        options: [
          { value: "NONE", label: "None / Pristine", severity: "NONE" },
          { value: "FAINT_RETENTION", label: "Faint Icon / Status Bar Shadow", indicatesDefect: true, severity: "LOW" },
          { value: "VISIBLE_BURN_IN", label: "Noticeable Persistent Burn-in", indicatesDefect: true, severity: "MEDIUM" },
          { value: "SEVERE_BURN_IN", label: "Severe Discoloration / Permanent Ghosting", indicatesDefect: true, severity: "HIGH" },
        ],
      },
      {
        id: "frame_bezel_condition",
        label: "Frame & Bezel Condition",
        description: "Check plastic/metal frame mounting and adhesion to display glass.",
        type: "SELECT",
        required: true,
        options: [
          { value: "INTACT_FLUSH", label: "Intact & Flush Adhesion", severity: "NONE" },
          { value: "SEPARATED_LIFTING", label: "Bezel Frame Separated / Lifting", indicatesDefect: true, severity: "MEDIUM" },
          { value: "BENT_FRAME", label: "Frame Bent / Warped", indicatesDefect: true, severity: "HIGH" },
          { value: "CRACKED_BEZEL", label: "Frame Cracked or Broken Tabs", indicatesDefect: true, severity: "HIGH" },
        ],
      },
      {
        id: "flex_cables_condition",
        label: "Display & Touch Flex Cables",
        description: "Physical inspection of ribbon cables, IC chips, and connector pins.",
        type: "SELECT",
        required: true,
        options: [
          { value: "PRISTINE", label: "Clean / No Creases or Tears", severity: "NONE" },
          { value: "CREASED_SHARP", label: "Sharp Micro-Crease (Functional)", indicatesDefect: true, severity: "LOW" },
          { value: "TORN_RIBBON", label: "Torn Ribbon / Sheared Traces", indicatesDefect: true, severity: "CRITICAL" },
          { value: "CORRODED_PINS", label: "Liquid Corrosion on Connector Pins", indicatesDefect: true, severity: "HIGH" },
        ],
        criticalDefectValues: ["TORN_RIBBON"],
      },
      {
        id: "ic_transfer_programmable",
        label: "IC Chip Transfer / EEPROM Status",
        description: "Original screen display IC status or EEPROM programmer compatibility.",
        type: "SELECT",
        required: true,
        options: [
          { value: "ORIGINAL_IC_PRESENT", label: "Original Screen IC Present & Untouched" },
          { value: "EEPROM_READABLE", label: "EEPROM Data Readable & Transferable" },
          { value: "IC_TRANSFERRED", label: "Micro-soldered IC Already Transferred" },
          { value: "NOT_APPLICABLE", label: "Not Applicable for this Model" },
        ],
      },
      {
        id: "true_tone_supported",
        label: "True Tone Support Verified",
        description: "EEPROM True Tone data can be programmed or transferred.",
        type: "BOOLEAN",
        required: true,
      },
    ],
  },

  // 2. Batteries
  BATTERY: {
    category: "BATTERY",
    categoryLabel: "Batteries & Power Cells",
    description: "Inspection checklist for physical battery safety, voltage, cycles, and BMS integrity.",
    questions: [
      {
        id: "swelling_check",
        label: "Physical Swelling / Hazard Check",
        description: "Inspect cell expansion or gas puffiness. Swollen batteries must be scrapped immediately.",
        type: "SELECT",
        required: true,
        options: [
          { value: "FLAT_NORMAL", label: "Completely Flat / Factory Spec", severity: "NONE" },
          { value: "SLIGHT_PUFFINESS", label: "Slight Puffiness (Sub-millimeter)", indicatesDefect: true, severity: "MEDIUM" },
          { value: "DANGEROUSLY_SWOLLEN", label: "Dangerously Swollen / Expanded Cell", indicatesDefect: true, severity: "CRITICAL" },
          { value: "PUNCTURED_LEAKING", label: "Punctured / Smelling / Leaking Electrolyte", indicatesDefect: true, severity: "CRITICAL" },
        ],
        criticalDefectValues: ["DANGEROUSLY_SWOLLEN", "PUNCTURED_LEAKING"],
      },
      {
        id: "measured_voltage_v",
        label: "Open Circuit Voltage (V)",
        description: "Direct voltage reading across battery terminals with multimeter (nominal 3.7V - 4.35V).",
        type: "NUMBER",
        unit: "V",
        required: true,
        min: 0,
        max: 5,
      },
      {
        id: "cycle_count",
        label: "Battery Cycle Count",
        description: "Total charge/discharge cycles read from battery gas gauge BMS.",
        type: "NUMBER",
        unit: "cycles",
        required: true,
        min: 0,
        max: 5000,
      },
      {
        id: "health_capacity_pct",
        label: "Health / Capacity Percentage (%)",
        description: "Current full charge capacity relative to factory design capacity.",
        type: "NUMBER",
        unit: "%",
        required: true,
        min: 0,
        max: 120,
      },
      {
        id: "bms_flex_status",
        label: "BMS Board & Flex Connector",
        description: "Inspect Battery Management System circuit board, spot welds, and flex ribbon.",
        type: "SELECT",
        required: true,
        options: [
          { value: "ORIGINAL_INTACT", label: "Original BMS Intact / Clean Welds", severity: "NONE" },
          { value: "REPLACED_BMS", label: "Third-Party BMS / Tag-on Flex Attached", severity: "NONE" },
          { value: "LOOSE_SPOT_WELDS", label: "Loose / Cracked Spot Welds", indicatesDefect: true, severity: "HIGH" },
          { value: "TORN_BMS_FLEX", label: "Torn Ribbon / Severed Power Trace", indicatesDefect: true, severity: "CRITICAL" },
        ],
        criticalDefectValues: ["TORN_BMS_FLEX"],
      },
      {
        id: "authenticity",
        label: "Cell Authenticity",
        description: "Verify manufacturer markings, QR matrix, and TI/Renisus gas gauge chip.",
        type: "SELECT",
        required: true,
        options: [
          { value: "OEM_ORIGINAL", label: "OEM Original" },
          { value: "CERTIFIED_AFTERMARKET", label: "Certified Premium Aftermarket (e.g. AmpSentrix)" },
          { value: "GENERIC_AFTERMARKET", label: "Generic Aftermarket" },
          { value: "SUSPECTED_COUNTERFEIT", label: "Suspected Counterfeit OEM Markings", indicatesDefect: true, severity: "HIGH" },
        ],
      },
      {
        id: "thermal_damage_present",
        label: "Thermal Damage / Burn Marks",
        description: "Signs of extreme heat, scorched wrapper, or triggered thermal cutoff fuse.",
        type: "BOOLEAN",
        required: true,
      },
    ],
  },

  // 3. Charging Ports
  CHARGING_PORT: {
    category: "CHARGING_PORT",
    categoryLabel: "Charging Port Assemblies",
    description: "Inspection checklist for connector socket, fast charging negotiation, and data pins.",
    questions: [
      {
        id: "connector_type",
        label: "Connector Interface",
        description: "Hardware port interface type.",
        type: "SELECT",
        required: true,
        options: [
          { value: "LIGHTNING", label: "Apple Lightning" },
          { value: "USB_C", label: "USB Type-C" },
          { value: "MICRO_USB", label: "Micro-USB" },
          { value: "PROPRIETARY", label: "Proprietary / MagSafe DC" },
        ],
      },
      {
        id: "pin_physical_integrity",
        label: "Socket Pins Physical Condition",
        description: "Microscopic inspection of connector pins for bent contacts, lint, or debris.",
        type: "SELECT",
        required: true,
        options: [
          { value: "CLEAN_INTACT", label: "Clean / Straight Pins / Clear Socket", severity: "NONE" },
          { value: "LINT_DIRT_BLOCKED", label: "Socket Blocked with Dirt / Lint (Cleanable)", indicatesDefect: true, severity: "LOW" },
          { value: "BENT_PINS", label: "Bent / Misaligned Internal Pins", indicatesDefect: true, severity: "HIGH" },
          { value: "CORRODED_OXIDIZED", label: "Oxidized / Green Corrosion on Pins", indicatesDefect: true, severity: "HIGH" },
          { value: "BURNT_SCORCHED", label: "Burnt / Arced Power Pins", indicatesDefect: true, severity: "CRITICAL" },
        ],
        criticalDefectValues: ["BURNT_SCORCHED"],
      },
      {
        id: "fast_charge_current_a",
        label: "Fast Charge Current Draw (A)",
        description: "Measured current draw under fast charging negotiation (Amps at standard voltage).",
        type: "NUMBER",
        unit: "A",
        required: true,
        min: 0,
        max: 6,
      },
      {
        id: "data_sync_recognized",
        label: "Host PC Data Sync Recognized",
        description: "Device establishes USB data connection with host computer (D+/D- pins functional).",
        type: "BOOLEAN",
        required: true,
      },
      {
        id: "integrated_microphone_test",
        label: "Integrated Primary Microphone",
        description: "Test voice recording clarity on bottom microphone integrated into port assembly.",
        type: "SELECT",
        required: true,
        options: [
          { value: "PASS_CLEAR", label: "Pass — Crisp Clear Audio", severity: "NONE" },
          { value: "MUFFLED_FAINT", label: "Muffled / Low Gain", indicatesDefect: true, severity: "MEDIUM" },
          { value: "STATIC_NOISE", label: "Hissing / Crackling Static", indicatesDefect: true, severity: "HIGH" },
          { value: "DEAD_NO_AUDIO", label: "Dead — Zero Audio Captured", indicatesDefect: true, severity: "HIGH" },
          { value: "NOT_APPLICABLE", label: "Not Applicable (No Mic on Port)" },
        ],
      },
      {
        id: "antenna_cellular_passthrough",
        label: "Antenna & Cellular Passthrough",
        description: "Cellular coaxial jumper connectors intact without bent center pins.",
        type: "SELECT",
        required: true,
        options: [
          { value: "INTACT_NORMAL", label: "Antenna Connectors Intact / Full Signal", severity: "NONE" },
          { value: "BENT_COAX_PIN", label: "Bent Center Coax Pin", indicatesDefect: true, severity: "HIGH" },
          { value: "SNAPPED_CONNECTOR", label: "Snapped Antenna Pad", indicatesDefect: true, severity: "HIGH" },
          { value: "NOT_APPLICABLE", label: "Not Applicable" },
        ],
      },
      {
        id: "headphone_audio_jack",
        label: "Integrated Headphone Jack (if present)",
        description: "3.5mm stereo jack audio output and switch detection.",
        type: "SELECT",
        required: true,
        options: [
          { value: "PASS_CLEAN", label: "Pass — Clean Stereo Output", severity: "NONE" },
          { value: "DISTORTED_CRACKLE", label: "Distorted / Intermittent Audio", indicatesDefect: true, severity: "MEDIUM" },
          { value: "NO_AUDIO", label: "No Audio / Broken Contacts", indicatesDefect: true, severity: "HIGH" },
          { value: "NOT_APPLICABLE", label: "Not Applicable" },
        ],
      },
    ],
  },

  // 4. Cameras
  CAMERA: {
    category: "CAMERA",
    categoryLabel: "Camera Modules",
    description: "Inspection checklist for image sensor, autofocus, optical stabilization, and lens clarity.",
    questions: [
      {
        id: "camera_module_type",
        label: "Camera Configuration",
        description: "Lens position and module configuration.",
        type: "SELECT",
        required: true,
        options: [
          { value: "REAR_MAIN_WIDE", label: "Rear Main Wide Angle" },
          { value: "REAR_ULTRA_WIDE", label: "Rear Ultra-Wide" },
          { value: "REAR_TELEPHOTO", label: "Rear Telephoto / Periscope" },
          { value: "REAR_MULTI_ARRAY", label: "Complete Rear Multi-Camera Array" },
          { value: "FRONT_SELFIE", label: "Front Selfie Camera" },
          { value: "FRONT_TRUE_DEPTH", label: "Front TrueDepth / Face ID Infrared Assembly" },
        ],
      },
      {
        id: "autofocus_speed",
        label: "Autofocus Function & Speed",
        description: "Test near (macro) and far focus switching speed and sharpness.",
        type: "SELECT",
        required: true,
        options: [
          { value: "FAST_CRISP", label: "Fast & Crisp Focus Lock", severity: "NONE" },
          { value: "SLOW_HUNTING", label: "Slow Focus Hunting / Sluggish", indicatesDefect: true, severity: "LOW" },
          { value: "BLURRY_FROZEN", label: "Frozen / Fails to Focus at any distance", indicatesDefect: true, severity: "HIGH" },
        ],
        criticalDefectValues: ["BLURRY_FROZEN"],
      },
      {
        id: "ois_stabilization",
        label: "OIS Optical Image Stabilization",
        description: "Check for voice-coil motor stabilization, vibration shudder, or audible clicking.",
        type: "SELECT",
        required: true,
        options: [
          { value: "STABLE_SMOOTH", label: "Smooth Stabilization / No Jitter", severity: "NONE" },
          { value: "VIBRATING_SHUDDER", label: "High-Frequency Shudder / Jittering Image", indicatesDefect: true, severity: "HIGH" },
          { value: "CLICKING_RATTLING", label: "Audible Clicking / Broken Coil", indicatesDefect: true, severity: "HIGH" },
          { value: "NO_OIS_SUPPORTED", label: "Model Does Not Support OIS" },
        ],
        criticalDefectValues: ["VIBRATING_SHUDDER", "CLICKING_RATTLING"],
      },
      {
        id: "sensor_spots_dust",
        label: "Sensor Cleanliness & Dark Spots",
        description: "Examine uniform white background for sensor dust or laser burn dead pixel clusters.",
        type: "SELECT",
        required: true,
        options: [
          { value: "CLEAR_NO_SPOTS", label: "Flawless — Completely Clear", severity: "NONE" },
          { value: "FAINT_DUST_SPECKS", label: "1-2 Faint Dust Specks (Cleanable)", indicatesDefect: true, severity: "LOW" },
          { value: "PERMANENT_DARK_SPOTS", label: "Permanent Dark Spots / Laser Burn Marks", indicatesDefect: true, severity: "HIGH" },
          { value: "HAZY_FOGGY", label: "Hazy / Foggy Internal Sensor Coating", indicatesDefect: true, severity: "HIGH" },
        ],
      },
      {
        id: "lens_glass_condition",
        label: "Camera Lens Optical Glass",
        description: "Surface condition of the lens element.",
        type: "SELECT",
        required: true,
        options: [
          { value: "PRISTINE", label: "Pristine / No Scratches", severity: "NONE" },
          { value: "MICRO_SCRATCHES", label: "Fine Micro-Scratches (Non-affecting)", indicatesDefect: true, severity: "LOW" },
          { value: "DEEP_SCRATCH", label: "Deep Scratch Causing Glare", indicatesDefect: true, severity: "HIGH" },
          { value: "CHIPPED_CRACKED", label: "Chipped or Cracked Lens Glass", indicatesDefect: true, severity: "CRITICAL" },
        ],
        criticalDefectValues: ["CHIPPED_CRACKED"],
      },
      {
        id: "zoom_switching_pass",
        label: "Optical Zoom Switching Pass",
        description: "Smooth multi-lens switching (0.5x, 1x, 2x, 5x) without black screen delay.",
        type: "BOOLEAN",
        required: true,
      },
      {
        id: "low_light_noise_pass",
        label: "Low-Light Noise & Color Calibration",
        description: "No extreme purple fringing or magenta cast in low-light capture.",
        type: "BOOLEAN",
        required: true,
      },
    ],
  },

  // 5. Speakers
  SPEAKER: {
    category: "SPEAKER",
    categoryLabel: "Acoustic Speaker Assemblies",
    description: "Inspection checklist for voice coil impedance, audio clarity, and protective mesh.",
    questions: [
      {
        id: "speaker_type",
        label: "Speaker Component",
        description: "Type and placement of acoustic transducer.",
        type: "SELECT",
        required: true,
        options: [
          { value: "EARPIECE_RECEIVER", label: "Earpiece Receiver Speaker" },
          { value: "LOUDSPEAKER_BUZZER", label: "Loudspeaker / Bottom Buzzer Box" },
          { value: "INTEGRATED_ACOUSTIC_MODULE", label: "Integrated Acoustic Chamber Module" },
        ],
      },
      {
        id: "audio_clarity",
        label: "Audio Output Clarity",
        description: "Play frequency sweep (100Hz - 10kHz) and verify clean acoustic tone.",
        type: "SELECT",
        required: true,
        options: [
          { value: "CRYSTAL_CLEAR", label: "Crystal Clear / No Distortion", severity: "NONE" },
          { value: "LIGHT_DISTORTION", label: "Light Distortion at Peak Frequencies", indicatesDefect: true, severity: "LOW" },
          { value: "HARSH_RATTLING", label: "Harsh Rattling / Torn Diaphragm", indicatesDefect: true, severity: "HIGH" },
          { value: "MUFFLED_FAINT", label: "Muffled / Very Low Decibel Volume", indicatesDefect: true, severity: "MEDIUM" },
          { value: "NO_SOUND", label: "Dead — Zero Sound Produced", indicatesDefect: true, severity: "CRITICAL" },
        ],
        criticalDefectValues: ["NO_SOUND"],
      },
      {
        id: "measured_impedance_ohms",
        label: "Voice Coil Impedance (Ω)",
        description: "DC resistance across speaker contacts measured with digital multimeter.",
        type: "NUMBER",
        unit: "Ω",
        required: true,
        min: 0,
        max: 50,
      },
      {
        id: "max_volume_distortion_free",
        label: "Max Volume Distortion-Free Pass",
        description: "Speaker plays at 100% system volume without voice-coil bottoming out.",
        type: "BOOLEAN",
        required: true,
      },
      {
        id: "protective_mesh_condition",
        label: "Protective Dust Mesh Condition",
        description: "Inspect acoustic mesh for dirt clogging, punctures, or missing screen.",
        type: "SELECT",
        required: true,
        options: [
          { value: "CLEAN_UNBLOCKED", label: "Clean & Unblocked Mesh", severity: "NONE" },
          { value: "CLOGGED_DIRT", label: "Clogged with Debris / Needs Cleaning", indicatesDefect: true, severity: "LOW" },
          { value: "TORN_PUNCTURED", label: "Torn / Punctured Mesh", indicatesDefect: true, severity: "MEDIUM" },
          { value: "MISSING_MESH", label: "Protective Mesh Completely Missing", indicatesDefect: true, severity: "HIGH" },
        ],
      },
      {
        id: "spring_contacts_condition",
        label: "Spring Contact Terminals",
        description: "Gold-plated spring fingers for connection to motherboard.",
        type: "SELECT",
        required: true,
        options: [
          { value: "PRISTINE_SPRINGY", label: "Gold Plated & Full Spring Tension", severity: "NONE" },
          { value: "BENT_FLAT", label: "Bent Flat / Weak Spring Tension", indicatesDefect: true, severity: "MEDIUM" },
          { value: "OXIDIZED_DIRTY", label: "Oxidized / Corroded Contacts", indicatesDefect: true, severity: "MEDIUM" },
          { value: "BROKEN_CONTACT", label: "Broken / Sheared Off Contact Pin", indicatesDefect: true, severity: "CRITICAL" },
        ],
        criticalDefectValues: ["BROKEN_CONTACT"],
      },
    ],
  },

  // 6. Flex Cables
  FLEX_CABLE: {
    category: "FLEX_CABLE",
    categoryLabel: "Flex Cables & Interconnect Ribbons",
    description: "Inspection checklist for ribbon continuity, tactile buttons, and connector pins.",
    questions: [
      {
        id: "flex_cable_type",
        label: "Flex Cable Type",
        description: "Circuit function of the flex ribbon.",
        type: "SELECT",
        required: true,
        options: [
          { value: "POWER_VOLUME_BUTTONS", label: "Power & Volume Button Flex" },
          { value: "WIRELESS_CHARGING_NFC", label: "Wireless Charging Coil & NFC Antenna Flex" },
          { value: "PROXIMITY_LIGHT_SENSOR", label: "Proximity & Ambient Light Sensor Flex" },
          { value: "MAIN_SUB_INTERCONNECT", label: "Main Board to Sub-Board Interconnect Cable" },
          { value: "FLASH_MICROPHONE_FLEX", label: "Rear Flash & Microphone Flex" },
          { value: "OTHER_RIBBON", label: "Other Specialty Ribbon Cable" },
        ],
      },
      {
        id: "ribbon_physical_integrity",
        label: "Ribbon Physical Integrity",
        description: "Check for sharp folding creases, micro-cracks, edge tears, or exposed copper.",
        type: "SELECT",
        required: true,
        options: [
          { value: "PRISTINE_FLEXIBLE", label: "Pristine & Supple / No Creases", severity: "NONE" },
          { value: "SHARP_CREASE", label: "Sharp Micro-Crease (Functional)", indicatesDefect: true, severity: "LOW" },
          { value: "SURFACE_NICKS", label: "Surface Polyimide Nicks / Scratch", indicatesDefect: true, severity: "LOW" },
          { value: "TORN_SEVERED", label: "Torn Ribbon / Cut Copper Traces", indicatesDefect: true, severity: "CRITICAL" },
        ],
        criticalDefectValues: ["TORN_SEVERED"],
      },
      {
        id: "tactile_actuation_clicky",
        label: "Tactile Button Dome Actuation",
        description: "Metal dome switch tactile feedback when pressed.",
        type: "SELECT",
        required: true,
        options: [
          { value: "CRISP_CLICKY", label: "Crisp & Clicky Tactile Actuation", severity: "NONE" },
          { value: "MUSHY_SOFT", label: "Mushy / Reduced Click Feedback", indicatesDefect: true, severity: "LOW" },
          { value: "STUCK_PRESSED", label: "Permanently Stuck in Pressed State", indicatesDefect: true, severity: "HIGH" },
          { value: "NOT_APPLICABLE", label: "Not Applicable (No Button Domes)" },
        ],
      },
      {
        id: "electrical_continuity_pass",
        label: "Electrical Trace Continuity Pass",
        description: "All conductive traces test positive for continuous signal without open circuit.",
        type: "BOOLEAN",
        required: true,
      },
      {
        id: "connector_gold_pins",
        label: "ZIF / Board-to-Board Connector Pins",
        description: "Inspect microscopic connector pins for oxidation, bridging, or sheared plastic housing.",
        type: "SELECT",
        required: true,
        options: [
          { value: "CLEAN_INTACT", label: "Clean Gold Pins & Intact Plastic Header", severity: "NONE" },
          { value: "OXIDIZED", label: "Minor Oxidation (Cleanable)", indicatesDefect: true, severity: "LOW" },
          { value: "BENT_PINS", label: "Bent / Displaced Connector Pins", indicatesDefect: true, severity: "HIGH" },
          { value: "CRACKED_HEADER", label: "Cracked Plastic Header / Missing Pins", indicatesDefect: true, severity: "CRITICAL" },
        ],
        criticalDefectValues: ["CRACKED_HEADER"],
      },
      {
        id: "surface_components_intact",
        label: "Surface-Mount Micro-Components Intact",
        description: "All ferrite beads, surface capacitors, and diodes present without shear marks.",
        type: "BOOLEAN",
        required: true,
      },
      {
        id: "liquid_damage_indicator_red",
        label: "Liquid Damage Indicator (LCI) Red / Pink",
        description: "Liquid contact indicator on flex has been activated by moisture exposure.",
        type: "BOOLEAN",
        required: true,
      },
    ],
  },

  // 7. Back Glass
  BACK_GLASS: {
    category: "BACK_GLASS",
    categoryLabel: "Back Glass & Rear Housing Covers",
    description: "Inspection checklist for glass integrity, camera frame alignment, MagSafe ring, and finish.",
    questions: [
      {
        id: "glass_structural_integrity",
        label: "Glass Structural Integrity",
        description: "Check rear glass panel for cracks, chips, or spiderweb fractures.",
        type: "SELECT",
        required: true,
        options: [
          { value: "INTACT_NO_CRACKS", label: "Intact — Flawless / No Cracks", severity: "NONE" },
          { value: "HAIRLINE_CRACK", label: "Single Hairline Crack", indicatesDefect: true, severity: "HIGH" },
          { value: "SHATTERED_SPIDERWEB", label: "Shattered / Spiderweb Cracking", indicatesDefect: true, severity: "CRITICAL" },
          { value: "MISSING_SHARDS", label: "Missing Glass Shards / Exposed Internals", indicatesDefect: true, severity: "CRITICAL" },
        ],
        criticalDefectValues: ["SHATTERED_SPIDERWEB", "MISSING_SHARDS"],
      },
      {
        id: "camera_bezel_frame",
        label: "Camera Bezel & Lens Ring Alignment",
        description: "Check pre-installed camera lens frame alignment and glass cleanliness.",
        type: "SELECT",
        required: true,
        options: [
          { value: "PRE_INSTALLED_PERFECT", label: "Pre-installed & Perfectly Flush", severity: "NONE" },
          { value: "SCRATCHED_BEZEL", label: "Bezel Surface Scratched / Chipped", indicatesDefect: true, severity: "LOW" },
          { value: "LOOSE_BEZEL", label: "Bezel Ring Loose / Improper Glue", indicatesDefect: true, severity: "MEDIUM" },
          { value: "FRAME_MISSING", label: "Camera Frame / Glass Missing", indicatesDefect: true, severity: "HIGH" },
          { value: "NOT_APPLICABLE", label: "Glass Only (No Camera Frame)" },
        ],
      },
      {
        id: "adhesive_gasket_status",
        label: "Pre-applied Adhesive / Gasket Status",
        description: "Verify factory adhesive condition and protective peel liners.",
        type: "SELECT",
        required: true,
        options: [
          { value: "FACTORY_PRE_APPLIED", label: "Factory Pre-applied Tape with Liner Intact", severity: "NONE" },
          { value: "CLEAN_NO_ADHESIVE", label: "Clean Glass (Requires Glue/Tape)", severity: "NONE" },
          { value: "OLD_STICKY_RESIDUE", label: "Old Sticky Residue Needs Removal", indicatesDefect: true, severity: "LOW" },
          { value: "DAMAGED_TAPE", label: "Damaged / Peeled Adhesive Tape", indicatesDefect: true, severity: "LOW" },
        ],
      },
      {
        id: "magsafe_magnetic_ring",
        label: "MagSafe / Qi Wireless Alignment Ring",
        description: "Integrated magnetic array alignment, strength, and grounding tape.",
        type: "SELECT",
        required: true,
        options: [
          { value: "MAGNETS_STRONG_ALIGNED", label: "Strong Magnets Perfectly Aligned", severity: "NONE" },
          { value: "WEAK_OR_MISALIGNED", label: "Weak Magnet Attraction / Misaligned", indicatesDefect: true, severity: "MEDIUM" },
          { value: "MAGNETS_MISSING", label: "Magnetic Array Missing", indicatesDefect: true, severity: "HIGH" },
          { value: "NOT_APPLICABLE", label: "Not Applicable for this Model" },
        ],
      },
      {
        id: "branding_and_finish",
        label: "Branding Markings & Surface Finish",
        description: "Verify logo accuracy, regulatory CE text, and OEM color matching.",
        type: "SELECT",
        required: true,
        options: [
          { value: "OEM_AUTHENTIC_FINISH", label: "OEM Authentic Finish & Clear Markings", severity: "NONE" },
          { value: "AFTERMARKET_CLEAN_BLANK", label: "Clean Blank Replacement (No Logos)", severity: "NONE" },
          { value: "COLOR_MISMATCH_SHADE", label: "Noticeable Color / Tint Mismatch", indicatesDefect: true, severity: "MEDIUM" },
          { value: "POOR_COUNTERFEIT_LOGO", label: "Poor Counterfeit Logo Printing", indicatesDefect: true, severity: "HIGH" },
        ],
      },
    ],
  },

  // 8. Small Parts
  SMALL_PARTS: {
    category: "SMALL_PARTS",
    categoryLabel: "Small Parts & Miscellaneous Hardware",
    description: "Inspection checklist for vibration motors, brackets, screws, and rubber gaskets.",
    questions: [
      {
        id: "small_part_type",
        label: "Hardware Component Type",
        description: "Classification of small part piece.",
        type: "SELECT",
        required: true,
        options: [
          { value: "TAPTIC_ENGINE_VIBRATOR", label: "Taptic Engine / Vibration Motor" },
          { value: "SIM_CARD_TRAY", label: "SIM Card Tray with Rubber Seal" },
          { value: "BRACKET_SHIELD_SET", label: "Internal Metal Bracket / Shield Set" },
          { value: "SCREW_SET_ASSORTMENT", label: "Screw Set Assortment" },
          { value: "RUBBER_GASKET_SEALS", label: "Rubber Gaskets & Foam Dampeners" },
          { value: "ANTENNA_GROUND_CLIP", label: "Antenna Ground Clip / Contact Spring" },
        ],
      },
      {
        id: "functional_actuation",
        label: "Mechanical / Haptic Actuation",
        description: "Test motor vibration resonance or mechanical latching.",
        type: "SELECT",
        required: true,
        options: [
          { value: "PASS_STRONG_HAPTIC", label: "Pass — Strong & Crisp Haptic Feedback", severity: "NONE" },
          { value: "WEAK_RATTLING_HAPTIC", label: "Weak / Rattling Motor Feedback", indicatesDefect: true, severity: "HIGH" },
          { value: "DEAD_MOTOR", label: "Dead — Zero Vibration", indicatesDefect: true, severity: "CRITICAL" },
          { value: "PASS_STATIC_PART", label: "Pass — Static Hardware Part (No Motor)", severity: "NONE" },
        ],
        criticalDefectValues: ["DEAD_MOTOR"],
      },
      {
        id: "screw_threads_condition",
        label: "Screw Threads & Driver Sockets",
        description: "Check for stripped threads, rounded hex/pentalobe sockets, or cross-threading.",
        type: "SELECT",
        required: true,
        options: [
          { value: "CLEAN_UNSTRIPPED", label: "Clean / Unstripped Driver Sockets", severity: "NONE" },
          { value: "PARTIALLY_ROUNDED", label: "Partially Rounded Heads (Usable)", indicatesDefect: true, severity: "LOW" },
          { value: "STRIPPED_UNUSABLE", label: "Completely Stripped / Head Sheared Off", indicatesDefect: true, severity: "CRITICAL" },
          { value: "NOT_APPLICABLE", label: "Not Applicable (No Screws)" },
        ],
        criticalDefectValues: ["STRIPPED_UNUSABLE"],
      },
      {
        id: "structural_alignment_straight",
        label: "Structural Straightness / No Warping",
        description: "Check metal brackets or trays for bending, kinks, or warped tabs.",
        type: "SELECT",
        required: true,
        options: [
          { value: "STRAIGHT_FLAT", label: "Straight / Factory Flat Alignment", severity: "NONE" },
          { value: "SLIGHT_BEND_CORRECTABLE", label: "Slight Bend (Straightenable)", indicatesDefect: true, severity: "LOW" },
          { value: "SEVERELY_WARPED", label: "Severely Bent / Kinked / Twisted", indicatesDefect: true, severity: "HIGH" },
        ],
      },
      {
        id: "waterproof_rubber_seal_intact",
        label: "Waterproof Rubber Gasket Seal",
        description: "Check elastomeric seal on SIM tray or port openings for tears or dry rot.",
        type: "SELECT",
        required: true,
        options: [
          { value: "INTACT_FLEXIBLE", label: "Seal Intact & Flexible", severity: "NONE" },
          { value: "TORN_MISSING_SEAL", label: "Rubber Seal Torn or Missing", indicatesDefect: true, severity: "MEDIUM" },
          { value: "NOT_APPLICABLE", label: "Not Applicable" },
        ],
      },
    ],
  },

  // 9. Complete Devices
  COMPLETE_DEVICE: {
    category: "COMPLETE_DEVICE",
    categoryLabel: "Complete Returned Devices",
    description: "Full diagnostic triage checklist for intact mobile phones, tablets, and handheld devices.",
    questions: [
      {
        id: "power_boot_status",
        label: "Power & Operating System Boot Status",
        description: "Verify device boots cleanly to operating system desktop.",
        type: "SELECT",
        required: true,
        options: [
          { value: "BOOTS_NORMAL_OS", label: "Boots Normally to OS / Home Screen", severity: "NONE" },
          { value: "BOOT_LOOP", label: "Boot Loop / Restarts Continuously", indicatesDefect: true, severity: "HIGH" },
          { value: "DFU_RECOVERY_MODE", label: "Stuck in Recovery / DFU Mode", indicatesDefect: true, severity: "MEDIUM" },
          { value: "NO_POWER_0MA", label: "No Power — 0mA Current Draw (Dead Motherboard)", indicatesDefect: true, severity: "CRITICAL" },
        ],
        criticalDefectValues: ["NO_POWER_0MA"],
      },
      {
        id: "activation_lock_status",
        label: "iCloud / Google FRP / MDM Lock Status",
        description: "Check remote activation locking. Locked devices CANNOT be restocked or relisted.",
        type: "SELECT",
        required: true,
        options: [
          { value: "CLEAN_UNLOCKED", label: "Clean / No iCloud / FRP / MDM Locks", severity: "NONE" },
          { value: "ICLOUD_LOCKED", label: "iCloud Locked / Lost Mode Active", indicatesDefect: true, severity: "CRITICAL" },
          { value: "GOOGLE_FRP_LOCKED", label: "Google FRP Locked (Factory Reset Protection)", indicatesDefect: true, severity: "CRITICAL" },
          { value: "MDM_ENROLLED", label: "Corporate MDM Enrolled / Supervised", indicatesDefect: true, severity: "HIGH" },
          { value: "BLACKLISTED_IMEI", label: "Blacklisted IMEI / Reported Lost or Stolen", indicatesDefect: true, severity: "CRITICAL" },
        ],
        criticalDefectValues: ["ICLOUD_LOCKED", "GOOGLE_FRP_LOCKED", "BLACKLISTED_IMEI"],
      },
      {
        id: "carrier_sim_lock",
        label: "Carrier SIM Lock Status",
        description: "Check network carrier lock status.",
        type: "SELECT",
        required: true,
        options: [
          { value: "FACTORY_UNLOCKED", label: "Factory Unlocked (All SIMs accepted)", severity: "NONE" },
          { value: "CARRIER_LOCKED", label: "Carrier Locked to Specific Network", severity: "NONE" },
          { value: "SIM_READER_FAULTY", label: "No SIM Detected / Faulty SIM Tray", indicatesDefect: true, severity: "HIGH" },
        ],
      },
      {
        id: "display_touch_operational",
        label: "Display & Touch Screen Fully Functional",
        description: "No dead touch areas, no cracks on active display, and uniform backlighting.",
        type: "BOOLEAN",
        required: true,
      },
      {
        id: "cameras_and_flash_operational",
        label: "Front & Rear Cameras and Flash Operational",
        description: "Both camera modules focus, shoot, and LED flash fires.",
        type: "BOOLEAN",
        required: true,
      },
      {
        id: "audio_speakers_mics_operational",
        label: "Earpiece, Loudspeaker & Microphones Operational",
        description: "Stereo audio output and input voice microphones functional.",
        type: "BOOLEAN",
        required: true,
      },
      {
        id: "wireless_connectivity_pass",
        label: "Wi-Fi, Bluetooth, Cellular & GPS Connectivity",
        description: "Device scans and associates with Wi-Fi AP and Bluetooth peripherals.",
        type: "BOOLEAN",
        required: true,
      },
      {
        id: "biometric_sensors_pass",
        label: "Biometric Authentication (Face ID / Fingerprint)",
        description: "Face ID sensor or Touch ID/fingerprint scanner enrolls and authenticates.",
        type: "SELECT",
        required: true,
        options: [
          { value: "PASS_AUTHENTICATED", label: "Pass — Biometrics Enroll & Unlock Fast", severity: "NONE" },
          { value: "FAILED_DISABLED", label: "Failed / Face ID or Touch ID Disabled", indicatesDefect: true, severity: "HIGH" },
          { value: "NOT_SUPPORTED", label: "Not Supported on this Model" },
        ],
      },
      {
        id: "battery_health_percentage",
        label: "Battery Health Capacity (%)",
        description: "Battery maximum capacity percentage reported by device diagnostics.",
        type: "NUMBER",
        unit: "%",
        required: true,
        min: 0,
        max: 100,
      },
      {
        id: "liquid_damage_indicators_clean",
        label: "Liquid Damage Indicators (LCI) Clean",
        description: "All internal and SIM slot liquid indicators are white/silver (not pink or red).",
        type: "BOOLEAN",
        required: true,
      },
    ],
  },
};

// ==============================================================================
// 5. ZOD VALIDATION SCHEMAS FOR 9 CATEGORIES
// ==============================================================================

export const LcdAssemblyChecklistSchema = z.object({
  touch_digitizer: z.enum(["FULL_PASS", "GHOST_TOUCH", "DEAD_ZONES", "UNRESPONSIVE"]),
  display_type: z.enum([
    "OEM_ORIGINAL",
    "OEM_REFURBISHED",
    "AFTERMARKET_HARD_OLED",
    "AFTERMARKET_SOFT_OLED",
    "AFTERMARKET_INCELL_LCD",
  ]),
  dead_pixels_count: z.number().int().min(0).max(50),
  backlight_uniformity: z.enum([
    "PERFECT",
    "LIGHT_BLEED",
    "PRESSURE_SPOTS",
    "LINES_ON_SCREEN",
    "BLACK_SPOTS_INK",
  ]),
  burn_in_retention: z.enum(["NONE", "FAINT_RETENTION", "VISIBLE_BURN_IN", "SEVERE_BURN_IN"]),
  frame_bezel_condition: z.enum([
    "INTACT_FLUSH",
    "SEPARATED_LIFTING",
    "BENT_FRAME",
    "CRACKED_BEZEL",
  ]),
  flex_cables_condition: z.enum(["PRISTINE", "CREASED_SHARP", "TORN_RIBBON", "CORRODED_PINS"]),
  ic_transfer_programmable: z.enum([
    "ORIGINAL_IC_PRESENT",
    "EEPROM_READABLE",
    "IC_TRANSFERRED",
    "NOT_APPLICABLE",
  ]),
  true_tone_supported: z.boolean(),
});

export const BatteryChecklistSchema = z.object({
  swelling_check: z.enum([
    "FLAT_NORMAL",
    "SLIGHT_PUFFINESS",
    "DANGEROUSLY_SWOLLEN",
    "PUNCTURED_LEAKING",
  ]),
  measured_voltage_v: z.number().min(0).max(5),
  cycle_count: z.number().int().min(0).max(5000),
  health_capacity_pct: z.number().min(0).max(120),
  bms_flex_status: z.enum([
    "ORIGINAL_INTACT",
    "REPLACED_BMS",
    "LOOSE_SPOT_WELDS",
    "TORN_BMS_FLEX",
  ]),
  authenticity: z.enum([
    "OEM_ORIGINAL",
    "CERTIFIED_AFTERMARKET",
    "GENERIC_AFTERMARKET",
    "SUSPECTED_COUNTERFEIT",
  ]),
  thermal_damage_present: z.boolean(),
});

export const ChargingPortChecklistSchema = z.object({
  connector_type: z.enum(["LIGHTNING", "USB_C", "MICRO_USB", "PROPRIETARY"]),
  pin_physical_integrity: z.enum([
    "CLEAN_INTACT",
    "LINT_DIRT_BLOCKED",
    "BENT_PINS",
    "CORRODED_OXIDIZED",
    "BURNT_SCORCHED",
  ]),
  fast_charge_current_a: z.number().min(0).max(6),
  data_sync_recognized: z.boolean(),
  integrated_microphone_test: z.enum([
    "PASS_CLEAR",
    "MUFFLED_FAINT",
    "STATIC_NOISE",
    "DEAD_NO_AUDIO",
    "NOT_APPLICABLE",
  ]),
  antenna_cellular_passthrough: z.enum([
    "INTACT_NORMAL",
    "BENT_COAX_PIN",
    "SNAPPED_CONNECTOR",
    "NOT_APPLICABLE",
  ]),
  headphone_audio_jack: z.enum([
    "PASS_CLEAN",
    "DISTORTED_CRACKLE",
    "NO_AUDIO",
    "NOT_APPLICABLE",
  ]),
});

export const CameraChecklistSchema = z.object({
  camera_module_type: z.enum([
    "REAR_MAIN_WIDE",
    "REAR_ULTRA_WIDE",
    "REAR_TELEPHOTO",
    "REAR_MULTI_ARRAY",
    "FRONT_SELFIE",
    "FRONT_TRUE_DEPTH",
  ]),
  autofocus_speed: z.enum(["FAST_CRISP", "SLOW_HUNTING", "BLURRY_FROZEN"]),
  ois_stabilization: z.enum([
    "STABLE_SMOOTH",
    "VIBRATING_SHUDDER",
    "CLICKING_RATTLING",
    "NO_OIS_SUPPORTED",
  ]),
  sensor_spots_dust: z.enum([
    "CLEAR_NO_SPOTS",
    "FAINT_DUST_SPECKS",
    "PERMANENT_DARK_SPOTS",
    "HAZY_FOGGY",
  ]),
  lens_glass_condition: z.enum([
    "PRISTINE",
    "MICRO_SCRATCHES",
    "DEEP_SCRATCH",
    "CHIPPED_CRACKED",
  ]),
  zoom_switching_pass: z.boolean(),
  low_light_noise_pass: z.boolean(),
});

export const SpeakerChecklistSchema = z.object({
  speaker_type: z.enum([
    "EARPIECE_RECEIVER",
    "LOUDSPEAKER_BUZZER",
    "INTEGRATED_ACOUSTIC_MODULE",
  ]),
  audio_clarity: z.enum([
    "CRYSTAL_CLEAR",
    "LIGHT_DISTORTION",
    "HARSH_RATTLING",
    "MUFFLED_FAINT",
    "NO_SOUND",
  ]),
  measured_impedance_ohms: z.number().min(0).max(50),
  max_volume_distortion_free: z.boolean(),
  protective_mesh_condition: z.enum([
    "CLEAN_UNBLOCKED",
    "CLOGGED_DIRT",
    "TORN_PUNCTURED",
    "MISSING_MESH",
  ]),
  spring_contacts_condition: z.enum([
    "PRISTINE_SPRINGY",
    "BENT_FLAT",
    "OXIDIZED_DIRTY",
    "BROKEN_CONTACT",
  ]),
});

export const FlexCableChecklistSchema = z.object({
  flex_cable_type: z.enum([
    "POWER_VOLUME_BUTTONS",
    "WIRELESS_CHARGING_NFC",
    "PROXIMITY_LIGHT_SENSOR",
    "MAIN_SUB_INTERCONNECT",
    "FLASH_MICROPHONE_FLEX",
    "OTHER_RIBBON",
  ]),
  ribbon_physical_integrity: z.enum([
    "PRISTINE_FLEXIBLE",
    "SHARP_CREASE",
    "SURFACE_NICKS",
    "TORN_SEVERED",
  ]),
  tactile_actuation_clicky: z.enum([
    "CRISP_CLICKY",
    "MUSHY_SOFT",
    "STUCK_PRESSED",
    "NOT_APPLICABLE",
  ]),
  electrical_continuity_pass: z.boolean(),
  connector_gold_pins: z.enum([
    "CLEAN_INTACT",
    "OXIDIZED",
    "BENT_PINS",
    "CRACKED_HEADER",
  ]),
  surface_components_intact: z.boolean(),
  liquid_damage_indicator_red: z.boolean(),
});

export const BackGlassChecklistSchema = z.object({
  glass_structural_integrity: z.enum([
    "INTACT_NO_CRACKS",
    "HAIRLINE_CRACK",
    "SHATTERED_SPIDERWEB",
    "MISSING_SHARDS",
  ]),
  camera_bezel_frame: z.enum([
    "PRE_INSTALLED_PERFECT",
    "SCRATCHED_BEZEL",
    "LOOSE_BEZEL",
    "FRAME_MISSING",
    "NOT_APPLICABLE",
  ]),
  adhesive_gasket_status: z.enum([
    "FACTORY_PRE_APPLIED",
    "CLEAN_NO_ADHESIVE",
    "OLD_STICKY_RESIDUE",
    "DAMAGED_TAPE",
  ]),
  magsafe_magnetic_ring: z.enum([
    "MAGNETS_STRONG_ALIGNED",
    "WEAK_OR_MISALIGNED",
    "MAGNETS_MISSING",
    "NOT_APPLICABLE",
  ]),
  branding_and_finish: z.enum([
    "OEM_AUTHENTIC_FINISH",
    "AFTERMARKET_CLEAN_BLANK",
    "COLOR_MISMATCH_SHADE",
    "POOR_COUNTERFEIT_LOGO",
  ]),
});

export const SmallPartsChecklistSchema = z.object({
  small_part_type: z.enum([
    "TAPTIC_ENGINE_VIBRATOR",
    "SIM_CARD_TRAY",
    "BRACKET_SHIELD_SET",
    "SCREW_SET_ASSORTMENT",
    "RUBBER_GASKET_SEALS",
    "ANTENNA_GROUND_CLIP",
  ]),
  functional_actuation: z.enum([
    "PASS_STRONG_HAPTIC",
    "WEAK_RATTLING_HAPTIC",
    "DEAD_MOTOR",
    "PASS_STATIC_PART",
  ]),
  screw_threads_condition: z.enum([
    "CLEAN_UNSTRIPPED",
    "PARTIALLY_ROUNDED",
    "STRIPPED_UNUSABLE",
    "NOT_APPLICABLE",
  ]),
  structural_alignment_straight: z.enum([
    "STRAIGHT_FLAT",
    "SLIGHT_BEND_CORRECTABLE",
    "SEVERELY_WARPED",
  ]),
  waterproof_rubber_seal_intact: z.enum([
    "INTACT_FLEXIBLE",
    "TORN_MISSING_SEAL",
    "NOT_APPLICABLE",
  ]),
});

export const CompleteDeviceChecklistSchema = z.object({
  power_boot_status: z.enum([
    "BOOTS_NORMAL_OS",
    "BOOT_LOOP",
    "DFU_RECOVERY_MODE",
    "NO_POWER_0MA",
  ]),
  activation_lock_status: z.enum([
    "CLEAN_UNLOCKED",
    "ICLOUD_LOCKED",
    "GOOGLE_FRP_LOCKED",
    "MDM_ENROLLED",
    "BLACKLISTED_IMEI",
  ]),
  carrier_sim_lock: z.enum(["FACTORY_UNLOCKED", "CARRIER_LOCKED", "SIM_READER_FAULTY"]),
  display_touch_operational: z.boolean(),
  cameras_and_flash_operational: z.boolean(),
  audio_speakers_mics_operational: z.boolean(),
  wireless_connectivity_pass: z.boolean(),
  biometric_sensors_pass: z.enum([
    "PASS_AUTHENTICATED",
    "FAILED_DISABLED",
    "NOT_SUPPORTED",
  ]),
  battery_health_percentage: z.number().min(0).max(100),
  liquid_damage_indicators_clean: z.boolean(),
});

export const CATEGORY_ZOD_SCHEMAS: Record<HardwareCategory, z.ZodSchema> = {
  LCD_ASSEMBLY: LcdAssemblyChecklistSchema,
  BATTERY: BatteryChecklistSchema,
  CHARGING_PORT: ChargingPortChecklistSchema,
  CAMERA: CameraChecklistSchema,
  SPEAKER: SpeakerChecklistSchema,
  FLEX_CABLE: FlexCableChecklistSchema,
  BACK_GLASS: BackGlassChecklistSchema,
  SMALL_PARTS: SmallPartsChecklistSchema,
  COMPLETE_DEVICE: CompleteDeviceChecklistSchema,
};

// ==============================================================================
// 6. VALIDATION FUNCTIONS
// ==============================================================================

/**
 * Validates arbitrary checklist details JSON payload against the specified category schema.
 * Throws InvalidChecklistDataError with precise field errors if invalid.
 */
export function validateCategoryChecklist(
  category: HardwareCategory,
  data: unknown
): Record<string, unknown> {
  const schema = CATEGORY_ZOD_SCHEMAS[category];
  if (!schema) {
    throw new InspectionChecklistError(
      `Unknown hardware category '${category}'. Valid categories: ${HARDWARE_CATEGORIES.join(", ")}`,
      400,
      "INVALID_CATEGORY"
    );
  }

  const result = schema.safeParse(data);
  if (!result.success) {
    throw new InvalidChecklistDataError(category, result.error.issues);
  }

  return result.data as Record<string, unknown>;
}

/**
 * Validates a serial number or 15-digit IMEI.
 * If 15 numeric digits are passed, strictly validates using Luhn mod-10 algorithm.
 */
export function validateSerialOrImei(value?: string | null): {
  isValid: boolean;
  isImei: boolean;
  cleaned: string;
  error?: string;
} {
  if (!value || value.trim().length === 0) {
    return { isValid: true, isImei: false, cleaned: "" };
  }

  const cleaned = value.trim();
  const is15DigitNumber = /^\d{15}$/.test(cleaned);

  if (is15DigitNumber) {
    const isLuhnValid = validateLuhnChecksum(cleaned);
    if (!isLuhnValid) {
      return {
        isValid: false,
        isImei: true,
        cleaned,
        error: `IMEI '${cleaned}' failed 15-digit Luhn mod-10 checksum validation.`,
      };
    }
    return { isValid: true, isImei: true, cleaned };
  }

  // Non-IMEI serial number alphanumeric format
  const isSerialValid = /^[A-Za-z0-9\-_]{4,32}$/.test(cleaned);
  if (!isSerialValid) {
    return {
      isValid: false,
      isImei: false,
      cleaned,
      error: `Serial number '${cleaned}' must be 4-32 alphanumeric characters.`,
    };
  }

  return { isValid: true, isImei: false, cleaned };
}

// ==============================================================================
// 7. AUTOMATED GRADING & RECOMMENDATION CALCULATION ENGINE
// ==============================================================================

export interface MultiCriteriaInspectionInput {
  skuVerified: boolean;
  modelVerified: boolean;
  serialImeiVerified: boolean;
  visibleDamage?: string[];
  missingAccessories?: string[];
  vendorWarrantyEligible?: boolean;
}

export interface SuggestedInspectionOutcome {
  suggestedAppearanceGrade: CosmeticGrade;
  suggestedFunctionalStatus: FunctionalStatus;
  suggestedFunctionalTestPassed: boolean;
  suggestedDisposition: DispositionChannel;
  criticalFlags: string[];
  reasons: string[];
}

/**
 * Computes deterministic suggested cosmetic grade, functional status, and disposition
 * based on general multi-criteria findings and category-specific checklist responses.
 */
export function computeSuggestedInspectionOutcome(
  category: HardwareCategory,
  multiCriteria: MultiCriteriaInspectionInput,
  checklistDetails: Record<string, any>
): SuggestedInspectionOutcome {
  const criticalFlags: string[] = [];
  const reasons: string[] = [];
  let hasCriticalHardwareFailure = false;
  let hasMajorDefect = false;
  let hasMinorDefect = false;

  const damageList = multiCriteria.visibleDamage ?? [];
  const missingList = multiCriteria.missingAccessories ?? [];

  // 1. General Visible Damage Analysis
  if (
    damageList.includes("SWOLLEN_CELL") ||
    damageList.includes("PUNCTURED_CASING") ||
    damageList.includes("BURNT_TRACE")
  ) {
    criticalFlags.push("CRITICAL_HAZARD_DAMAGE");
    reasons.push("Critical hazard visible damage detected (swollen/punctured/burnt).");
    hasCriticalHardwareFailure = true;
  }

  if (
    damageList.includes("CRACKED_GLASS") ||
    damageList.includes("TORN_FLEX") ||
    damageList.includes("BENT_FRAME")
  ) {
    hasMajorDefect = true;
    reasons.push("Major physical damage present (cracked glass/torn flex/bent frame).");
  }

  if (damageList.includes("DEEP_SCRATCHES") || damageList.includes("LIQUID_INGRESS")) {
    hasMajorDefect = true;
    reasons.push("Deep scratches or liquid indicator tripped.");
  }

  if (damageList.includes("MICRO_SCRATCHES") || missingList.length > 0) {
    hasMinorDefect = true;
    reasons.push("Minor micro-scratches or missing accessories noted.");
  }

  // 2. Category-Specific Critical Checks
  switch (category) {
    case "LCD_ASSEMBLY": {
      const touch = checklistDetails.touch_digitizer;
      if (touch === "UNRESPONSIVE" || touch === "DEAD_ZONES" || touch === "GHOST_TOUCH") {
        hasCriticalHardwareFailure = true;
        criticalFlags.push("TOUCH_DIGITIZER_FAILURE");
        reasons.push(`Touch digitizer defective (${touch}).`);
      }
      const backlight = checklistDetails.backlight_uniformity;
      if (backlight === "LINES_ON_SCREEN" || backlight === "BLACK_SPOTS_INK") {
        hasCriticalHardwareFailure = true;
        criticalFlags.push("OLED_PANEL_FAILURE");
        reasons.push(`Display panel defective (${backlight}).`);
      }
      if (checklistDetails.flex_cables_condition === "TORN_RIBBON") {
        hasCriticalHardwareFailure = true;
        criticalFlags.push("TORN_DISPLAY_FLEX");
        reasons.push("Display flex ribbon is torn.");
      }
      break;
    }

    case "BATTERY": {
      const swelling = checklistDetails.swelling_check;
      if (swelling === "DANGEROUSLY_SWOLLEN" || swelling === "PUNCTURED_LEAKING") {
        hasCriticalHardwareFailure = true;
        criticalFlags.push("HAZARDOUS_BATTERY_SWELLING");
        reasons.push(`Battery physically hazardous: ${swelling}. Immediate scrap required.`);
      }
      if (checklistDetails.thermal_damage_present) {
        hasCriticalHardwareFailure = true;
        criticalFlags.push("THERMAL_DAMAGE_DETECTED");
        reasons.push("Battery has visible thermal runaway or burn damage.");
      }
      if (checklistDetails.health_capacity_pct < 80) {
        hasMajorDefect = true;
        reasons.push(`Battery capacity below threshold: ${checklistDetails.health_capacity_pct}%.`);
      }
      break;
    }

    case "CHARGING_PORT": {
      const pin = checklistDetails.pin_physical_integrity;
      if (pin === "BURNT_SCORCHED" || pin === "CORRODED_OXIDIZED") {
        hasCriticalHardwareFailure = true;
        criticalFlags.push("BURNT_CORRODED_PORT");
        reasons.push(`Charging socket pins burnt or corroded (${pin}).`);
      }
      if (!checklistDetails.data_sync_recognized) {
        hasMajorDefect = true;
        reasons.push("Host computer data synchronization failed.");
      }
      break;
    }

    case "CAMERA": {
      if (
        checklistDetails.autofocus_speed === "BLURRY_FROZEN" ||
        checklistDetails.ois_stabilization === "VIBRATING_SHUDDER" ||
        checklistDetails.lens_glass_condition === "CHIPPED_CRACKED"
      ) {
        hasCriticalHardwareFailure = true;
        criticalFlags.push("CAMERA_HARDWARE_FAILURE");
        reasons.push("Camera autofocus, OIS, or optical glass is broken.");
      }
      break;
    }

    case "SPEAKER": {
      if (
        checklistDetails.audio_clarity === "NO_SOUND" ||
        checklistDetails.spring_contacts_condition === "BROKEN_CONTACT"
      ) {
        hasCriticalHardwareFailure = true;
        criticalFlags.push("SPEAKER_DEAD");
        reasons.push("Speaker voice coil or contact terminal is dead/broken.");
      }
      break;
    }

    case "FLEX_CABLE": {
      if (
        checklistDetails.ribbon_physical_integrity === "TORN_SEVERED" ||
        checklistDetails.electrical_continuity_pass === false
      ) {
        hasCriticalHardwareFailure = true;
        criticalFlags.push("FLEX_SEVERED_OR_OPEN_CIRCUIT");
        reasons.push("Flex cable is severed or electrical continuity failed.");
      }
      break;
    }

    case "BACK_GLASS": {
      const glass = checklistDetails.glass_structural_integrity;
      if (glass === "SHATTERED_SPIDERWEB" || glass === "MISSING_SHARDS") {
        hasCriticalHardwareFailure = true;
        criticalFlags.push("SHATTERED_BACK_GLASS");
        reasons.push("Back glass is shattered or missing shards.");
      } else if (glass === "HAIRLINE_CRACK") {
        hasMajorDefect = true;
        reasons.push("Back glass has a hairline crack.");
      }
      break;
    }

    case "SMALL_PARTS": {
      if (
        checklistDetails.functional_actuation === "DEAD_MOTOR" ||
        checklistDetails.screw_threads_condition === "STRIPPED_UNUSABLE"
      ) {
        hasCriticalHardwareFailure = true;
        criticalFlags.push("SMALL_PART_DEFECTIVE");
        reasons.push("Small part motor is dead or screw threads stripped.");
      }
      break;
    }

    case "COMPLETE_DEVICE": {
      const lock = checklistDetails.activation_lock_status;
      if (lock === "ICLOUD_LOCKED" || lock === "GOOGLE_FRP_LOCKED" || lock === "BLACKLISTED_IMEI") {
        criticalFlags.push("ACTIVATION_LOCKED");
        reasons.push(`Device is remotely locked: ${lock}. Cannot restock or relist.`);
      }
      if (checklistDetails.power_boot_status === "NO_POWER_0MA") {
        hasCriticalHardwareFailure = true;
        criticalFlags.push("DEVICE_DEAD_MOTHERBOARD");
        reasons.push("Device has 0mA current draw and does not power on.");
      }
      break;
    }
  }

  // 3. Determine Functional Status
  let suggestedFunctionalStatus: FunctionalStatus = "PASS";
  let suggestedFunctionalTestPassed = true;

  if (hasCriticalHardwareFailure) {
    suggestedFunctionalStatus = "FAIL";
    suggestedFunctionalTestPassed = false;
  } else if (hasMajorDefect) {
    suggestedFunctionalStatus = "PARTIAL_FAIL";
    suggestedFunctionalTestPassed = false;
  }

  // 4. Determine Appearance Grade
  let suggestedAppearanceGrade: CosmeticGrade = "GRADE_A";

  if (hasCriticalHardwareFailure) {
    suggestedAppearanceGrade = "DEFECTIVE";
  } else if (hasMajorDefect) {
    suggestedAppearanceGrade = "GRADE_C";
  } else if (hasMinorDefect) {
    suggestedAppearanceGrade = "GRADE_B";
  } else {
    suggestedAppearanceGrade = "GRADE_A";
  }

  // 5. Determine Recommended Disposition
  let suggestedDisposition: DispositionChannel = "RESTOCK";

  if (criticalFlags.includes("ACTIVATION_LOCKED")) {
    suggestedDisposition = "HOLD";
    reasons.push("Route to HOLD for buyer return dispute resolution.");
  } else if (criticalFlags.includes("HAZARDOUS_BATTERY_SWELLING") || criticalFlags.includes("CRITICAL_HAZARD_DAMAGE")) {
    suggestedDisposition = "SCRAP";
    reasons.push("Route to SCRAP for hazardous disposal.");
  } else if (hasCriticalHardwareFailure) {
    if (multiCriteria.vendorWarrantyEligible) {
      suggestedDisposition = "RETURN_TO_VENDOR";
      reasons.push("Route to RETURN_TO_VENDOR under manufacturer warranty.");
    } else {
      suggestedDisposition = "SCRAP";
      reasons.push("Route to SCRAP as hardware is non-recoverable.");
    }
  } else if (hasMajorDefect) {
    suggestedDisposition = "REPAIR";
    reasons.push("Route to REPAIR station for refurbishment.");
  } else if (hasMinorDefect) {
    suggestedDisposition = "RELIST";
    reasons.push("Route to RELIST on eBay as B/C-grade refurbished stock.");
  } else {
    suggestedDisposition = "RESTOCK";
    reasons.push("Item is pristine Grade A and passes functional tests. Route to RESTOCK.");
  }

  return {
    suggestedAppearanceGrade,
    suggestedFunctionalStatus,
    suggestedFunctionalTestPassed,
    suggestedDisposition,
    criticalFlags,
    reasons,
  };
}
