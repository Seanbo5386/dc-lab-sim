import { describe, expect, it } from "vitest";
import { ALL_SYSTEM_TYPES } from "@/data/hardwareSpecs";
import { INCIDENT_TEMPLATES } from "@/data/incidentTemplates";
import narratives from "@/data/narrativeScenarios.json";
import { mapIncidentFault } from "@/hooks/useIncidentSession";
import { getThermalThresholds } from "@/simulation/clusterPhysicsEngine";
import { ScenarioContext } from "@/store/scenarioContext";
import type {
  FaultInjectionConfig,
  NarrativeScenario,
} from "@/types/scenarios";
import { createCustomCluster } from "@/utils/clusterFactory";
import { MetricsSimulator } from "@/utils/metricsSimulator";
import { applyRemediation } from "@/utils/remediationEngine";
import { applyFaultsToContext } from "@/utils/scenarioLoader";

const scenarios = (narratives.scenarios as NarrativeScenario[])
  .map((s) => ({
    id: s.id,
    batches: [s.faults, ...s.steps.map((step) => step.autoFaults)].filter(
      (b): b is FaultInjectionConfig[] => !!b?.length,
    ),
  }))
  .filter((s) => s.batches.length);
const incidents = INCIDENT_TEMPLATES.map((t) => ({
  id: t.id,
  batches: [
    t.primaryFaults.map(({ faultType }, gpuId) =>
      mapIncidentFault({ faultType, nodeId: "dgx-00", gpuId }),
    ),
  ],
}));

describe.each(ALL_SYSTEM_TYPES)("fault endurance on %s", (arch) => {
  it.each([...scenarios, ...incidents])("$id", ({ id, batches }) => {
    const ctx = new ScenarioContext(
      id,
      JSON.parse(JSON.stringify(createCustomCluster(8, arch))),
    );
    const sim = new MetricsSimulator();
    const active: FaultInjectionConfig[] = [];
    for (const batch of batches) {
      applyFaultsToContext(batch, ctx);
      active.push(...batch);
      for (const node of ctx.getCluster().nodes) {
        let gpus = node.gpus;
        for (let i = 0; i < 180; i++)
          gpus = sim.tick({ gpus, hcas: [], slurmState: node.slurmState }).gpus;
        for (const gpu of gpus) {
          ctx.updateGPU(node.id, gpu.id, gpu);
          const expectedOffBus = active.some(
            (f) =>
              f.nodeId === node.id &&
              f.gpuId === gpu.id &&
              f.type === "xid-error" &&
              (f.parameters?.xid ?? 79) === 79,
          );
          expect(gpu.xidErrors.some((x) => x.code === 79)).toBe(expectedOffBus);
          expect(
            [
              gpu.memoryUsed,
              gpu.powerDraw,
              gpu.temperature,
              gpu.clocksSM,
              gpu.utilization,
            ].every(Number.isFinite),
          ).toBe(true);
        }
      }
      for (const f of active) {
        const p = f.parameters;
        if (
          f.type === "allocate-job" &&
          (p?.state ?? "RUNNING") === "RUNNING"
        ) {
          for (const id of p?.nodeIds ?? [f.nodeId]) {
            for (const g of ctx
              .getNode(id)!
              .gpus.slice(0, p?.gpusPerNode ?? 8)) {
              expect(g.allocatedJobId).toBeDefined();
              expect(
                Math.abs(g.utilization - (p?.utilization ?? 85)),
              ).toBeLessThan(1);
            }
          }
        }
        if (f.gpuId === undefined) continue;
        const gpu = ctx.getGPU(f.nodeId, f.gpuId)!;
        if (f.type === "thermal") {
          const { shutdown } = getThermalThresholds(gpu.name);
          expect(gpu.temperature).toBeLessThan(shutdown);
          expect(gpu.temperature).toBeGreaterThanOrEqual(
            Math.min(p?.targetTemp ?? 95, shutdown - 1.5) - 1.5,
          );
        }
        if (f.type === "memory-full")
          expect(gpu.memoryUsed).toBe(
            Math.min(p?.memoryUsed ?? 79000, gpu.memoryTotal),
          );
        if (f.type === "power")
          expect(gpu.powerDraw).toBeGreaterThanOrEqual(
            0.95 * Math.min(p?.powerDraw ?? 700, gpu.powerLimit),
          );
        if (f.type === "xid-error")
          expect(gpu.xidErrors.some((x) => x.code === (p?.xid ?? 79))).toBe(
            true,
          );
        if (f.type === "ecc-error")
          expect(gpu.eccErrors.doubleBit).toBeGreaterThanOrEqual(
            p?.doubleBit ?? 1,
          );
        if (
          ["gpu-hang", "nvlink-failure", "driver-error", "pcie-error"].includes(
            f.type,
          )
        )
          expect(gpu.healthStatus).not.toBe("OK");
      }
    }
  });

  it("can intentionally shut down and recover with a single power cycle", () => {
    const ctx = new ScenarioContext("shutdown", createCustomCluster(1, arch));
    const sim = new MetricsSimulator();
    applyFaultsToContext(
      [
        {
          nodeId: "dgx-00",
          gpuId: 0,
          type: "thermal",
          severity: "critical",
          parameters: { targetTemp: 120, allowShutdown: true },
        },
      ],
      ctx,
    );
    const node = ctx.getNode("dgx-00")!;
    let gpu = node.gpus[0];
    const advance = () => {
      for (let i = 0; i < 300; i++)
        gpu = sim.tick({ gpus: [gpu], hcas: [], slurmState: "idle" }).gpus[0];
    };
    advance();
    expect(gpu.xidErrors.filter((x) => x.code === 79)).toHaveLength(1);
    const fix = applyRemediation(gpu, node, "power-cycle");
    expect(fix.outcome).toBe("fixed");
    gpu = { ...gpu, ...fix.gpuUpdates };
    advance();
    expect(gpu.xidErrors).toHaveLength(0);
    expect(gpu.temperature).toBeLessThan(getThermalThresholds(gpu.name).maxOp);
  });
});
