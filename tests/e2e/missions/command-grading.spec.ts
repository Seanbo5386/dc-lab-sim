import { test, expect } from "@playwright/test";
import { MissionRunner } from "./mission-helpers";
import { ALL_MISSIONS } from "./mission-data";

test("a failed MST query before startup cannot count toward a later step", async ({
  page,
}) => {
  test.setTimeout(60000);
  const runner = new MissionRunner(page);
  await runner.enterSimulator();
  const mission = ALL_MISSIONS.find(
    (m) => m.id === "domain1-bringup-ib-fabric-init",
  )!;
  await runner.launchMission(mission.title);
  const panel = page.getByTestId("mission-instruction-panel");
  const next = panel.getByRole("button", { name: /Next/ });
  const status = panel.getByRole("button", { name: /mst status/ });
  await runner.executeCommand("mst status");
  await runner.executeCommand("mst start");
  await expect(status).toBeEnabled();
  await expect(next).toHaveCount(0);
  for (const command of [
    "mst status --help",
    "mst status | bogusfilter",
    "mst status |",
  ]) {
    await runner.executeCommand(command);
    await expect(status).toBeEnabled();
    await expect(next).toHaveCount(0);
  }
  await runner.executeCommand(" sudo mst status");
  await expect(status).toBeDisabled();
  await runner.clickNextOrFinish();
  await runner.waitForStepNumber(2, mission.steps.length);
});
