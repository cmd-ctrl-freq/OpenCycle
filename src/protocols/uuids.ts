import { uuid } from '../util/bytes';

/**
 * Every GATT service/characteristic OpenCycle knows about.
 *
 * Web Bluetooth only exposes services that are listed in `optionalServices`
 * (or a scan filter), so the probe lists every candidate here. Vendor UUIDs
 * come from published reverse-engineering of Saris/CycleOps Hammer units.
 */
export const SVC = {
  genericAccess: uuid(0x1800),
  deviceInfo: uuid(0x180a),
  battery: uuid(0x180f),
  heartRate: uuid(0x180d),
  cyclingSpeedCadence: uuid(0x1816),
  cyclingPower: uuid(0x1818),
  fitnessMachine: uuid(0x1826),
  /** CycleOps / Saris proprietary control service. */
  cycleOps: 'c0f4013a-a837-4165-bab9-654ef70747c6',
  /** Tacx FE-C over BLE (not Saris, listed so probes of other trainers are useful). */
  tacxFec: '6e40fec1-b5a3-f393-e0a9-e50e24dcca9e',
  /** Wahoo fitness machine extension service seen on KICKRs. */
  wahooFitness: 'a026ee0b-0a7d-4ab3-97fa-f1500f9feb8b',
  /** Common firmware-update services, to learn which chipset/bootloader the H3 uses. */
  nordicDfu: uuid(0xfe59),
  silabsOta: '1d14d6ee-fd63-4fa1-bfa4-8f47b42119f0',
} as const;

export const CHR = {
  // Device information
  manufacturerName: uuid(0x2a29),
  modelNumber: uuid(0x2a24),
  firmwareRevision: uuid(0x2a26),
  hardwareRevision: uuid(0x2a27),
  softwareRevision: uuid(0x2a28),
  // Cycling power
  cpMeasurement: uuid(0x2a63),
  cpFeature: uuid(0x2a65),
  sensorLocation: uuid(0x2a5d),
  cpControlPoint: uuid(0x2a66),
  /** Wahoo legacy trainer control, lives inside the Cycling Power service. */
  wahooTrainer: 'a026e005-0a7d-4ab3-97fa-f1500f9feb8b',
  // Fitness machine
  ftmsFeature: uuid(0x2acc),
  indoorBikeData: uuid(0x2ad2),
  trainingStatus: uuid(0x2ad3),
  supportedResistanceRange: uuid(0x2ad6),
  supportedPowerRange: uuid(0x2ad8),
  ftmsControlPoint: uuid(0x2ad9),
  machineStatus: uuid(0x2ada),
  // CycleOps
  cycleOpsControl: 'ca31a533-a858-4dc7-a650-fdeb6dad4c14',
  // Heart rate
  hrMeasurement: uuid(0x2a37),
} as const;

/** All services the app asks permission for. */
export const ALL_OPTIONAL_SERVICES: string[] = Object.values(SVC);

const NAMES: Record<string, string> = Object.fromEntries([
  ...Object.entries(SVC).map(([k, v]) => [v, `svc:${k}`]),
  ...Object.entries(CHR).map(([k, v]) => [v, k]),
]);

export function uuidName(u: string): string | undefined {
  return NAMES[u.toLowerCase()];
}
