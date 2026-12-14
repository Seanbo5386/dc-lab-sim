import { test, expect } from "@playwright/test";
import { ALL_MISSIONS } from "./mission-data";
import { MissionRunner } from "./mission-helpers";
import { seedUiFlags } from "../setup/seedUiFlags";

for (const check of [
  {
    id: "domain5-memory-mystery",
    step: 3,
    field: "memory.used",
    gpu: 0,
    delay: 5000,
    low: 75000,
    high: 81920,
  },
  {
    id: "domain5-cable-detective",
    step: 2,
    field: "temperature.gpu",
    gpu: 3,
    delay: 55000,
    low: 89,
    high: 91,
  },
]) {
  test(
    check.id + " keeps its diagnostic evidence while running",
    async ({ page }) => {
      test.setTimeout(120000);
      const mission = ALL_MISSIONS.find((m) => m.id === check.id)!;
      const runner = new MissionRunner(page);
      await runner.enterSimulator();
      await runner.launchMission(mission.title);
      for (let i = 0; i < check.step - 1; i++)
        await runner.runStep(mission.steps[i], {
          nextStepNumber: i + 2,
          totalSteps: mission.steps.length,
        });
      await page.waitForTimeout(check.delay);
      if (check.gpu === 3) await runner.executeCommand("ssh dgx-05");
      await runner.executeCommand(
        "nvidia-smi --query-gpu=" +
          check.field +
          " --format=csv,noheader,nounits -i " +
          check.gpu,
      );
      const lines = await page
        .locator('[data-testid="terminal"] .xterm-rows > div')
        .allTextContents();
      const values = lines
        .map((line) => line.trim())
        .filter((line) => /^\d+(?:\.\d+)?$/.test(line));
      const measurement = Number(values[values.length - 1]);
      expect(measurement, lines.join("\n")).toBeGreaterThanOrEqual(check.low);
      expect(measurement).toBeLessThanOrEqual(check.high);
      if (check.field === "memory.used") {
        await runner.executeCommand("docker ps");
        await expect(
          page.locator('[data-testid="terminal"] .xterm-rows'),
        ).toContainText("orphan-gpu-0");
        await runner.executeCommand("docker stop orphan-gpu-0");
        await page.waitForTimeout(2000);
        await runner.executeCommand(
          "nvidia-smi --query-gpu=memory.used --format=csv,noheader,nounits -i 0",
        );
        const after = (
          await page
            .locator('[data-testid="terminal"] .xterm-rows > div')
            .allTextContents()
        )
          .map((line) => line.trim())
          .filter((line) => /^\d+(?:\.\d+)?$/.test(line));
        expect(Number(after[after.length - 1])).toBeLessThan(1000);
      }
    },
  );
}
test("progress survives a busy dashboard and page hide", async ({ page }) => {
  await seedUiFlags(page);
  await page.goto("/");
  await expect(page.getByTestId("terminal")).toBeVisible();
  await expect
    .poll(
      () =>
        page.evaluate(() => !!localStorage.getItem("nvidia-simulator-storage")),
      { timeout: 18000 },
    )
    .toBe(true);
  const version = await page.evaluate(() => {
    window.dispatchEvent(new Event("pagehide"));
    return JSON.parse(localStorage.getItem("nvidia-simulator-storage")!)
      .version;
  });
  expect(version).toBe(3);
});

test("empty review closes and an answered exam requires confirmation", async ({
  page,
}) => {
  await seedUiFlags(page);
  await page.goto("/");
  await page.getByTestId("nav-exams").click();
  await page.getByRole("button", { name: "Start Review Mistakes" }).click();
  await expect(page.getByText("Nothing to review yet")).toBeVisible();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Close", exact: true })
    .click();
  await page.getByRole("button", { name: "Start Quick Quiz" }).click();
  await page.locator('input[name^="question-"]').first().check();
  await page.getByTitle("Exit Exam").click();
  await expect(page.getByText("Leave exam?", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Leave exam", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Start Quick Quiz" }),
  ).toBeVisible();
});
