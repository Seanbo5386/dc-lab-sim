import type { GPU, InfiniBandHCA } from "@/types/hardware";
import {
  ClusterPhysicsEngine,
  clampFaultTargetTemp,
  AMBIENT_TEMP,
  NORMAL_FULL_LOAD_TEMP,
  THERMAL_CEILING,
  IDLE_POWER_FLOOR,
  getRatedTDP,
} from "@/simulation/clusterPhysicsEngine";

export interface MetricsUpdate {
  gpus: GPU[];
  hcas: InfiniBandHCA[];
}

/** Per-node input for one metrics tick (PHYS-7: slurmState drives HCA traffic). */
export interface MetricsTickInput {
  gpus: GPU[];
  hcas: InfiniBandHCA[];
  slurmState: "idle" | "alloc" | "drain" | "down";
}

/**
 * Utilization (%) above which a GPU is treated as "under load" even without a
 * Slurm-allocated job. Chosen to separate real workloads (inference ~60,
 * training ~95) from idle jitter (<2%) and the "idle" workload pattern (~10%).
 */
const ACTIVE_UTILIZATION_THRESHOLD = 15;

export class MetricsSimulator {
  private intervalId: number | null = null;
  private isRunning: boolean = false;
  private physicsEngine: ClusterPhysicsEngine;

  constructor() {
    this.physicsEngine = new ClusterPhysicsEngine();
  }

  /** Expose the physics engine for external access to threshold events. */
  getPhysicsEngine(): ClusterPhysicsEngine {
    return this.physicsEngine;
  }

  start(
    updateCallback: (
      updater: (data: MetricsTickInput) => MetricsUpdate,
    ) => void,
    interval: number = 1000,
  ) {
    if (this.isRunning) return;

    this.isRunning = true;
    this.intervalId = window.setInterval(() => {
      updateCallback((data) => this.tick(data));
    }, interval);
  }

  // Legacy method for backwards compatibility
  startGpuOnly(
    updateCallback: (updater: (gpus: GPU[]) => GPU[]) => void,
    interval: number = 1000,
  ) {
    if (this.isRunning) return;

    this.isRunning = true;
    this.intervalId = window.setInterval(() => {
      updateCallback((gpus) => this.updateGpuMetrics(gpus));
    }, interval);
  }

  stop() {
    if (this.intervalId !== null) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
    this.isRunning = false;
  }

  tick(data: MetricsTickInput): MetricsUpdate {
    return {
      gpus: this.updateGpuMetrics(data.gpus),
      hcas: this.updateHcaMetrics(data.hcas, data.slurmState),
    };
  }

  private updateHcaMetrics(
    hcas: InfiniBandHCA[],
    slurmState: "idle" | "alloc" | "drain" | "down",
  ): InfiniBandHCA[] {
    // Error counters remain stable during normal operation -- errors
    // should only be injected through explicit fault scenarios (unchanged
    // from before). Traffic counters, however, advance under genuine load
    // (an allocated Slurm job actually using the node), not tick-count-
    // driven randomness -- this is what makes perfquery's delta-sampling
    // methodology actually work (PHYS-7).
    if (slurmState !== "alloc") return hcas;

    return hcas.map((hca) => ({
      ...hca,
      ports: hca.ports.map((port) => {
        // A Down/Polling port (e.g. the ib-port-error fault) carries no
        // traffic -- accumulating counters on it would contradict the very
        // fault a learner is meant to diagnose via perfquery/ibporterrors.
        // Leave it as the SAME reference so the tick's shallow-compare
        // write-back gate correctly treats it as unchanged.
        if (port.state !== "Active") return port;
        return {
          ...port,
          xmitDataBytes: port.xmitDataBytes + 12500000, // ~100 Mb/s sustained, per tick
          rcvDataBytes: port.rcvDataBytes + 11000000,
          xmitPkts: port.xmitPkts + 8500,
          rcvPkts: port.rcvPkts + 7800,
        };
      }),
    }));
  }

  private updateGpuMetrics(gpus: GPU[]): GPU[] {
    return gpus.map((gpu) => {
      // A GPU is under load if Slurm has allocated a job to it OR a workload
      // has been applied directly (sandbox "Apply Workload" sets a high
      // utilization without an allocatedJobId).
      const isActive =
        gpu.allocatedJobId != null ||
        gpu.utilization > ACTIVE_UTILIZATION_THRESHOLD;

      // Utilization: stable under load, near-zero when idle
      const newUtilization =
        gpu.faultPins?.utilization ??
        (isActive
          ? Math.max(
              5,
              Math.min(100, gpu.utilization + (Math.random() - 0.5) * 1.0),
            )
          : Math.random() * 2);

      // Memory: static per job allocation, driver overhead when idle
      const newMemoryUsed =
        gpu.faultPins?.memoryUsed ??
        (isActive
          ? Math.max(
              0,
              Math.min(
                gpu.memoryTotal,
                gpu.memoryUsed + (Math.random() - 0.5) * 20,
              ),
            )
          : 50 + Math.random() * 150);

      // ECC errors: only accumulate under load, at realistic rates
      const eccSingleBitIncrement = isActive && Math.random() < 0.00005 ? 1 : 0;
      const eccDoubleBitIncrement =
        isActive && Math.random() < 0.0000005 ? 1 : 0;

      const jittered: GPU = {
        ...gpu,
        utilization: Math.round(newUtilization * 10) / 10,
        memoryUsed: Math.round(newMemoryUsed),
        eccErrors: {
          ...gpu.eccErrors,
          singleBit: gpu.eccErrors.singleBit + eccSingleBitIncrement,
          doubleBit: gpu.eccErrors.doubleBit + eccDoubleBitIncrement,
          aggregated: {
            singleBit:
              gpu.eccErrors.aggregated.singleBit + eccSingleBitIncrement,
            doubleBit:
              gpu.eccErrors.aggregated.doubleBit + eccDoubleBitIncrement,
          },
        },
      };

      // Power, temperature, and clock throttling are computed entirely by
      // the physics engine now — no second, competing formula (PHYS-8).
      return this.physicsEngine.tickGPU(jittered);
    });
  }

  // Simulate a specific workload pattern
  simulateWorkload(
    gpus: GPU[],
    pattern: "idle" | "training" | "inference" | "stress",
  ): GPU[] {
    const utilizationTarget = {
      idle: 5,
      training: 95,
      inference: 60,
      stress: 100,
    }[pattern];

    return gpus.map((gpu) => {
      if (gpu.xidErrors.some((x) => x.code === 79)) return gpu;
      const utilization =
        gpu.faultPins?.utilization ??
        Math.max(
          0,
          Math.min(100, utilizationTarget + (Math.random() - 0.5) * 10),
        );
      const memoryUsed =
        pattern === "idle"
          ? gpu.memoryTotal * 0.01
          : pattern === "training"
            ? gpu.memoryTotal * 0.9
            : gpu.memoryTotal * 0.6;

      // Jump directly to tickGPU's steady state for the new utilization
      // (same load-ratio/NORMAL_FULL_LOAD_TEMP split it uses every tick) so
      // the GPU is internally consistent immediately and ticking it forward
      // afterward barely moves it, instead of visibly re-settling.
      //
      // Same rule as tickGPU: the RATIO divides by the fixed rated TDP, not
      // by gpu.powerLimit (which -pl can lower) — only the DISPLAYED power
      // number is computed relative to the current limit.
      const targetPower =
        gpu.powerLimit *
        (IDLE_POWER_FLOOR + (utilization / 100) * (1 - IDLE_POWER_FLOOR));
      const ratedTDP = getRatedTDP(gpu.name);
      const loadRatio = Math.min(targetPower / ratedTDP, 1);
      const faultRatio = (gpu.activeFaultHeatWatts ?? 0) / ratedTDP;
      const targetTemp = clampFaultTargetTemp(
        AMBIENT_TEMP +
          loadRatio * (NORMAL_FULL_LOAD_TEMP - AMBIENT_TEMP) +
          faultRatio * (THERMAL_CEILING - AMBIENT_TEMP),
        gpu.name,
      );

      return {
        ...gpu,
        utilization: Math.round(utilization * 10) / 10,
        memoryUsed: gpu.faultPins?.memoryUsed ?? Math.round(memoryUsed),
        powerDraw: Math.round(targetPower * 10) / 10,
        temperature: Math.round(targetTemp * 10) / 10,
      };
    });
  }

  // Inject a fault for troubleshooting practice
  injectFault(
    gpu: GPU,
    faultType: "xid" | "ecc" | "thermal" | "nvlink" | "power" | "pcie",
  ): GPU {
    switch (faultType) {
      case "xid":
        return {
          ...gpu,
          xidErrors: [
            ...gpu.xidErrors,
            {
              code: 48,
              timestamp: new Date(),
              description: "Double-bit ECC error",
              severity: "Critical",
            },
          ],
          healthStatus: "Critical",
        };

      case "ecc":
        return {
          ...gpu,
          eccErrors: {
            ...gpu.eccErrors,
            doubleBit: gpu.eccErrors.doubleBit + 1,
          },
          healthStatus: "Critical",
        };

      case "thermal": {
        // A moderate persistent fault (48% of RATED TDP as extra heat, on
        // top of whatever load-driven power already exists) — replaces the
        // old one-shot `temperature: 85` snap, which self-erased within a
        // few ticks once the next physics pass pulled it back toward the
        // (unaffected) load-derived target (PHYS-9/LIVE-2). This value
        // persists until a remediation action clears it. Uses the GPU's
        // RATED TDP (not the current, possibly-capped powerLimit) so the
        // fault's severity matches what tickGPU's faultRatio calculation
        // expects — see the formula note in Task 2.
        //
        // 48% (not 60%) is deliberate: this represents a SINGLE-GPU cooling
        // fault (e.g. degraded fan/paste) — remediationEngine's
        // classifyFault() treats it as recoverable via `set-power-limit`
        // ("thermal", 85-89.9°C) as opposed to a node-wide "thermal-alert"
        // (>=90°C) that demands a power-cycle. At 60%, a lone idle GPU's
        // equilibrium temperature overshoots past 90°C and into
        // "thermal-alert" territory, making `set-power-limit` always
        // "insufficient" for a fault this UI labels as a single-GPU "Thermal
        // Issue" — 48% settles in the mid-80s across architectures instead,
        // squarely in the fault kind its own remediation profile expects.
        //
        // That 48% was verified against an IDLE GPU. If this fault is
        // injected on a GPU already under a training/stress workload, 48%
        // added on top of near-full load saturates the ceiling (95°C) —
        // crossing back into "thermal-alert" territory and making
        // set-power-limit insufficient again, for the exact same reason 60%
        // was rejected. Scale the added heat down as current utilization
        // rises (the GPU's own load is already contributing thermal load,
        // so less additional heat is needed to reach the same target), with
        // a floor so the fault stays meaningfully diagnosable even under
        // heavy load.
        return {
          ...gpu,
          activeFaultHeatWatts:
            getRatedTDP(gpu.name) *
            (0.2 + 0.28 * Math.max(0, 1 - gpu.utilization / 100)),
          healthStatus: "Warning",
        };
      }

      case "nvlink":
        return {
          ...gpu,
          nvlinks: gpu.nvlinks.map((link, idx) =>
            idx === 0
              ? { ...link, status: "Down" as const, txErrors: 100 }
              : link,
          ),
          healthStatus: "Warning",
        };

      case "power":
        return {
          ...gpu,
          faultPins: { ...gpu.faultPins, powerDraw: gpu.powerLimit * 0.95 },
          powerDraw: gpu.powerLimit * 0.95,
          healthStatus: "Warning",
        };

      case "pcie":
        return {
          ...gpu,
          xidErrors: [
            ...gpu.xidErrors,
            {
              code: 62,
              timestamp: new Date(),
              description: "PCIe Internal error - GPU hardware or software",
              severity: "Critical",
            },
          ],
          healthStatus: "Critical",
        };

      default:
        return gpu;
    }
  }
}

/**
 * Inject an ib-port-error fault onto a specific port of the given HCA
 * (K2). Sets a real (non-zero) symbol-error count and flips the port to
 * the "Polling" physical state (no active peer -- the real IBTA state a
 * degraded/flapping cable produces), unlocking the perfquery/ibporterrors/
 * ibcableerrors/iblinkinfo diagnosis toolchain this phase made state-aware.
 *
 * A standalone sibling to MetricsSimulator.injectFault, not a new case
 * inside it: injectFault operates on a GPU, this operates on an
 * InfiniBandHCA (a different object shape living on DGXNode.hcas).
 * Follows the same "return a new object, don't mutate in place" pattern.
 */
export function injectHCAFault(
  hca: InfiniBandHCA,
  portIndex: number,
): InfiniBandHCA {
  return {
    ...hca,
    ports: hca.ports.map((port, idx) =>
      idx === portIndex
        ? {
            ...port,
            physicalState: "Polling" as const,
            state: "Down" as const,
            errors: {
              ...port.errors,
              symbolErrors: port.errors.symbolErrors + 150,
              linkDowned: port.errors.linkDowned + 1,
            },
          }
        : port,
    ),
  };
}
