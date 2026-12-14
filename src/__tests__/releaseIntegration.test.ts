import { describe, expect, it, vi } from "vitest";
import { ScenarioContext } from "@/store/scenarioContext";
import { createCustomCluster } from "@/utils/clusterFactory";
import { applyFaultsToContext } from "@/utils/scenarioLoader";
import { parse } from "@/utils/commandParser";
import { ContainerSimulator } from "@/simulators/containerSimulator";
import { DcgmiSimulator } from "@/simulators/dcgmiSimulator";
import { NvidiaSmiSimulator } from "@/simulators/nvidiaSmiSimulator";
import { SlurmSimulator } from "@/simulators/slurmSimulator";
import { ALL_SYSTEM_TYPES } from "@/data/hardwareSpecs";
import type { CommandContext } from "@/types/commands";

function session(arch: (typeof ALL_SYSTEM_TYPES)[number] = "DGX-H100") {
  const sc = new ScenarioContext("release", createCustomCluster(8, arch));
  const context: CommandContext = {
    currentNode: "dgx-00",
    currentPath: "/root",
    history: [],
    environment: {},
    scenarioContext: sc,
  };
  return { sc, context };
}
describe("cross-tool state in a mission", () => {
  it.each(ALL_SYSTEM_TYPES)("sees the actual rack expansion on %s", (arch) => {
    const { sc, context } = session(arch);
    const slurm = new SlurmSimulator();
    const check = () =>
      slurm.executeScontrol(parse("scontrol show node dgx-09"), context);
    expect(check().exitCode).not.toBe(0);
    applyFaultsToContext(
      [8, 9, 10, 11].map((id) => ({
        type: "add-node",
        nodeId: "dgx-" + String(id).padStart(2, "0"),
        severity: "warning",
      })),
      sc,
    );
    expect(sc.getCluster().nodes).toHaveLength(12);
    expect(check().exitCode).toBe(0);
    expect(check().output).toContain("dgx-09");
  });
  it("isolates health watches between missions", async () => {
    const sim = new DcgmiSimulator();
    await sim["initializeDefinitionRegistry"]();
    const a = session().context,
      b = session().context;
    expect(sim.execute(parse("dcgmi health -s a"), a).exitCode).toBe(0);
    expect(sim.execute(parse("dcgmi health -f"), a).output).toMatch(
      /PCIe\s+\| On/,
    );
    expect(sim.execute(parse("dcgmi health -f"), b).output).toMatch(
      /PCIe\s+\| Off/,
    );
  });
  it("targets one GPU when setting and querying compute mode", async () => {
    const { sc, context } = session();
    const sim = new NvidiaSmiSimulator();
    await sim["initializeDefinitionRegistry"]();
    const run = (cmd: string) =>
      sim.execute(parse("nvidia-smi " + cmd), context);
    expect(run("-i 3 -c EXCLUSIVE_PROCESS").exitCode).toBe(0);
    expect(sc.getGPU("dgx-00", 3)?.computeMode).toBe("Exclusive_Process");
    expect(sc.getGPU("dgx-00", 0)?.computeMode).toBe("Default");
    expect(
      run("--query-gpu=compute_mode --format=csv,noheader -i 3").output.trim(),
    ).toBe("Exclusive_Process");
    expect(
      run("--query-gpu=compute_mode --format=csv -i 99").exitCode,
    ).not.toBe(0);
  });
  it("exposes the memory holder until the correct process stops", async () => {
    const { sc, context } = session();
    const docker = new ContainerSimulator(),
      smi = new NvidiaSmiSimulator();
    await Promise.all([
      docker["initializeDefinitionRegistry"](),
      smi["initializeDefinitionRegistry"](),
    ]);
    const run = (cmd: string) =>
      docker.execute(parse("docker " + cmd), context);
    const pmon = () =>
      smi.execute(parse("nvidia-smi pmon -s m"), context).output;
    applyFaultsToContext(
      [
        {
          type: "memory-full",
          nodeId: "dgx-00",
          gpuId: 0,
          severity: "critical",
          parameters: { memoryUsed: 79000 },
        },
      ],
      sc,
    );
    expect(pmon()).toContain("79000");
    expect(run("ps").output).toContain("orphan-gpu-0");
    run("container prune -f");
    expect(run("stop unrelated").exitCode).not.toBe(0);
    expect(sc.getGPU("dgx-00", 0)?.memoryUsed).toBe(79000);
    expect(run("stop orphan-gpu-0").exitCode).toBe(0);
    expect(run("ps").output).not.toContain("orphan-gpu-0");
    expect(pmon()).not.toContain("79000");
    expect(sc.getGPU("dgx-00", 0)?.memoryUsed).toBe(0);
    expect(sc.getGPU("dgx-00", 0)?.faultPins?.memoryUsed).toBeUndefined();
  });
  it("allocates and cancels a batch across two nodes without undoing a drain", async () => {
    const { sc, context } = session();
    const slurm = new SlurmSimulator();
    await slurm["initializeDefinitionRegistry"]();
    vi.useFakeTimers();
    try {
      const submit = (n: number) =>
        slurm.executeSbatch(
          parse("sbatch --nodes=2 --gres=gpu:" + n + " train.sh"),
          context,
        );
      expect(submit(99).exitCode).not.toBe(0);
      const job = submit(3);
      expect(job.exitCode).toBe(0);
      const id = Number(job.output.match(/job (\d+)/)?.[1]);
      vi.advanceTimersByTime(200);
      for (const node of ["dgx-00", "dgx-01"]) {
        expect(sc.getNode(node)?.slurmState).toBe("alloc");
        expect(
          sc.getNode(node)?.gpus.filter((g) => g.allocatedJobId === id),
        ).toHaveLength(3);
      }
      sc.setSlurmState("dgx-00", "drain");
      expect(
        slurm.executeScancel(parse("scancel " + id), context).exitCode,
      ).toBe(0);
      expect(sc.getNode("dgx-00")?.slurmState).toBe("drain");
      expect(sc.getNode("dgx-01")?.slurmState).toBe("idle");
      expect(
        sc
          .getCluster()
          .nodes.flatMap((n) => n.gpus)
          .some((g) => g.allocatedJobId === id),
      ).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
