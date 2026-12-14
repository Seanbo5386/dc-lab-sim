import { describe, expect, it } from "vitest";
import data from "@/data/narrativeScenarios.json";
import type { NarrativeScenario } from "@/types/scenarios";
import type { CommandContext } from "@/types/commands";
import { narrativeToScenario } from "../narrativeAdapter";
import {
  canCreditMissionCommand,
  validateCommandExecuted,
} from "../commandValidator";
import { ScenarioValidator } from "../scenarioValidator";

const missions = (data.scenarios as NarrativeScenario[]).map(
  narrativeToScenario,
);
const steps = missions.flatMap((mission) => mission.steps);
const context = {
  currentNode: "dgx-00",
  currentPath: "/root",
  environment: {},
  history: [],
} as CommandContext;

describe("guided mission grading", () => {
  it("accepts the authored commands and rejects help for every command step", () => {
    let checked = 0;
    for (const step of steps) {
      const commands = step.validationRules?.[0]?.expectedCommands;
      if (!commands?.length) continue;
      checked++;
      const help = commands[0].split(" ")[0] + " --help";
      expect(
        ScenarioValidator.validateCommand(help, "", step, context).passed,
        step.title,
      ).toBe(false);
      expect(
        ScenarioValidator.isStepComplete(step, [help], context),
        step.title,
      ).toBe(false);
      expect(validateCommandExecuted(help, commands), step.title).toBe(false);
      expect(
        ScenarioValidator.validateCommand(
          commands[commands.length - 1],
          "",
          step,
          context,
          commands.slice(0, -1),
        ).passed,
        step.title,
      ).toBe(true);
    }
    expect(checked).toBeGreaterThanOrEqual(364);
  });

  it.each([
    ["nvidia-smi -r -i 6", "nvidia-smi", false],
    ["nvidia-smi -r -i 6", "nvidia-smi -q -i 6", false],
    ["nvidia-smi -r -i 6", "nvidia-smi -r -i 5", false],
    ["nvidia-smi -r -i 6", "nvidia-smi -i 6 -r", true],
    ["nvidia-smi -r -i 6", " sudo nvidia-smi --id=6 --gpu-reset ", true],
    ["nvidia-smi -r -i 6", "nvidia-smi -i 6 -r --help", false],
    ["nvidia-smi -q -i 6", "nvidia-smi --query --id 6", true],
    ["nvidia-smi", "nvidia-smi -h", false],
    ["nvidia-smi", "nvidia-smi --version", false],
    ["nvidia-smi | grep GPU", "nvidia-smi", false],
    ["nvidia-smi | grep GPU", "nvidia-smi | wc -l", false],
    ["scontrol show node dgx-09", "scontrol show node dgx-01", false],
    ["dcgmi diag -r 2", "dcgmi diag -r 3", false],
    ["dcgmi diag -r 2", "dcgmi diag --run 2", true],
    ["dcgmi diag -r 2", "dcgmi diag --help", false],
    ["nvidia-smi nvlink -s", "nvidia-smi nvlink --status", true],
    ["sinfo -Nel", "sinfo -nel", false],
    ["free -h", "free -h", true],
  ] as const)("expects %s when given %s", (expected, cmd, passed) => {
    const step = steps.find(
      (s) =>
        s.expectedCommands?.length === 1 && s.expectedCommands[0] === expected,
    )!;
    expect(
      ScenarioValidator.validateCommand(cmd, "", step, context).passed,
    ).toBe(passed);
    expect(validateCommandExecuted(cmd, [expected])).toBe(passed);
  });

  it("credits the exact diagnostic failure only on the affected XID step", () => {
    const step = missions.find((s) => s.id === "domain5-xid-investigation")!
      .steps[7];
    const diag = "dcgmi diag -r 2";
    const xid = { exitCode: 1, output: "GPU has fallen off the bus (XID 79)." };
    expect(canCreditMissionCommand(diag, xid, step)).toBe(true);
    expect(canCreditMissionCommand(diag, { ...xid, exitCode: 2 }, step)).toBe(
      false,
    );
    expect(
      canCreditMissionCommand(diag, { ...xid, output: "invalid flag" }, step),
    ).toBe(false);
    expect(canCreditMissionCommand("dcgmi diag -r 3", xid, step)).toBe(false);
    expect(canCreditMissionCommand(diag, xid, steps[0])).toBe(false);
    expect(
      canCreditMissionCommand(
        "dcgmi --help",
        { exitCode: 0, output: "usage" },
        step,
      ),
    ).toBe(false);
  });
});
