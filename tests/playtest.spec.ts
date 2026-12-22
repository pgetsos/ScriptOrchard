import { freePorts } from "./ports";
import { chooseWritingAndGames } from "./onboarding";
import { test, expect, type Page } from "@playwright/test";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { choice, freshGame, line } from "../shared/game.ts";
import type { Project } from "../shared/model.ts";

const [port] = await freePorts(1);

const url = `http://127.0.0.1:${port}/`;

async function snapshot(
  page: Page,
): Promise<{ project: Project; rev: number }> {
  const response = await page.request.get(url + "api/project");
  expect(response.ok()).toBe(true);
  return response.json();
}

async function command(page: Page, text: string) {
  await page.keyboard.press("Control+k");
  const input = page.locator("dialog.palette input");
  await input.fill(text);
  await input.press("Enter");
  await expect(input).toHaveCount(0);
}

test("edit a graph, play both modes, resume after editing and save a replayable route", async ({
  page,
}) => {
  const dir = mkdtempSync(join(tmpdir(), "orchard-playtest-"));
  const password = crypto.randomUUID();
  const server = spawn(process.execPath, ["server/main.ts"], {
    env: {
      ...process.env,
      PORT: String(port),
      HOST: "127.0.0.1",
      DATA_DIR: dir,
      WRITER_PASSWORD: password,
      SECURE_COOKIE: "false",
      SEED_PATH: "",
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const editor = page.getByRole("textbox", { name: "Scene text" }).first();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  try {
    await once(server.stdout, "data");
    await page.goto(url);
    await page.getByLabel("Workspace password").fill(password);
    await button("Sign in").click();
    await chooseWritingAndGames(page);
    await expect(editor).toBeVisible();

    const { project, rev } = await snapshot(page);
    const scene = project.acts[0].chapters[0].scenes[0].id;
    const a = {
      ...line(scene),
      speaker: "Ada",
      text: "Ready to depart?",
      entry: "departure",
    };
    const b = { ...line(scene), speaker: "Rin", text: "On the platform." };
    const board = { ...choice(), text: "Board the train" };
    board.effects.push({ variable: "tickets", op: "add", value: 1 });
    const locked = { ...choice(), text: "Show a ticket" };
    locked.conditions.push({ variable: "tickets", op: ">", value: 0 });
    a.choices.push(board, locked);
    project.game = {
      ...freshGame(),
      lines: [a, b],
      variables: [
        {
          id: "tickets",
          title: "Tickets",
          kind: "Item",
          initial: 0,
          character: "",
        },
      ],
    };
    const seeded = await page.request.put(url + "api/project", {
      headers: { "X-Writer": "1" },
      data: { project, rev },
    });
    expect(seeded.ok()).toBe(true);
    await page.reload();
    await expect(editor).toBeVisible();
    await command(page, "Flowchart");
    const card = (id: string) => page.locator(`[data-card-id="${id}"]`);
    const destination = card(b.id).locator(".chart-title");
    const edges = card(a.id).locator(".chart-edge");
    await expect(destination).toBeVisible();
    await button("Fit").click();
    // Drag one response onto the destination. Connect the other using only the keyboard.
    await edges.first().dragTo(destination);
    await expect(edges.first()).toContainText("Rin");
    await edges.last().press("Enter");
    await page
      .getByRole("combobox", { name: "Connect to", exact: true })
      .selectOption(b.id);
    await expect(edges.last()).toContainText("Rin");
    await button("Fold Ada · Ready to depart?").click();
    await expect(destination).toHaveCount(0);
    await button("Expand Ada · Ready to depart?").click();

    await destination.dblclick();
    const text = card(b.id).getByRole("textbox", { name: "Edit text for Rin" });
    await text.fill("The door is open.");
    await text.press("Enter");
    await expect(destination).toContainText("The door is open.");
    await card(a.id).getByRole("checkbox").check();
    await card(b.id).getByRole("checkbox").check();
    await card(a.id)
      .getByRole("button", { name: /^Move Ada · / })
      .press("ArrowDown");
    await expect
      .poll(async () => {
        const lines = (await snapshot(page)).project.game!.lines;
        return lines.map((l) => l.position?.y);
      })
      .toEqual([60, 60]);
    await button("Duplicate 2").click();
    await expect(page.locator(".story-chart .node")).toHaveCount(4);
    await expect
      .poll(async () => {
        const lines = (await snapshot(page)).project.game!.lines;
        return (
          lines.length === 4 &&
          !lines[2].entry &&
          lines[2].choices.every((c) => c.target === lines[3].id) &&
          lines[2].choices[0].id !== board.id
        );
      })
      .toBe(true);
    await button("Reset layout").click();
    await expect
      .poll(async () =>
        (await snapshot(page)).project.game!.lines.every((l) => !l.position),
      )
      .toBe(true);

    await button("Play from here").click();
    await expect(button("Show a ticket")).toBeDisabled();
    const tickets = page.getByRole("spinbutton", { name: "Tickets · Item" });
    await tickets.fill("2");
    await expect(button("Show a ticket")).toBeEnabled();
    await button("Restart here").click();
    await expect(tickets).toHaveValue("0");
    await button("Player").click();
    await expect(button("Show a ticket")).toHaveCount(0);
    await button("Board the train").click();
    await expect(
      page.getByRole("heading", { name: "The door is open." }),
    ).toBeVisible();
    await button("Developer").click();
    await expect(tickets).toHaveValue("1");
    await button("Step back").click();
    await expect(tickets).toHaveValue("0");
    await button("Board the train").click();
    await button("Player").click();
    await button("Scene preview").click();
    await button("Edit this line").click();
    await page.locator("#line-text").fill("Mind the gap.");
    await button("Resume playtest").click();
    await expect(button("Player")).toHaveAttribute("aria-pressed", "true");
    await expect(button("Scene preview")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await button("Developer").click();
    await expect(
      page.getByRole("heading", { name: "Mind the gap." }),
    ).toBeVisible();
    await expect(tickets).toHaveValue("1");
    await button("Replay path").click();
    await expect(
      page.getByRole("heading", { name: "Mind the gap." }),
    ).toBeVisible({ timeout: 10000 });
    await button("Show flowchart").click();
    await expect(card(a.id)).toHaveAttribute("data-played", "true");
    await expect(card(b.id)).toHaveAttribute("data-played", "true");
    await expect(card(b.id).locator(".chart-grip")).toContainText("Playing");

    await command(page, "Play");
    await expect(
      page.getByRole("heading", { name: "Mind the gap." }),
    ).toBeVisible();
    await page.locator(".save-play-path summary").click();
    await page
      .getByRole("textbox", { name: "Test name" })
      .fill("Depart by train");
    await expect(
      page.getByRole("combobox", { name: "Expected result" }),
    ).toHaveValue(b.id);
    await button("Save test").click();
    await button("Open saved test").click();
    await expect(page.getByRole("textbox", { name: "Test name" })).toHaveValue(
      "Depart by train",
    );
    await button("Run checks").click();
    await expect(
      page.getByText("Depart by train · Passed", { exact: true }),
    ).toBeVisible();
    await expect
      .poll(
        async () => (await snapshot(page)).project.game!.scenarios?.[0]?.path,
      )
      .toEqual([board.id]);
    const persisted = (await snapshot(page)).project.game!;
    expect(persisted.variables[0].initial).toBe(0);
    expect(persisted.lines[1].text).toBe("Mind the gap.");
    expect(errors).toEqual([]);
  } finally {
    if (server.exitCode === null) {
      const exited = once(server, "exit");
      server.kill();
      await exited;
    }
    rmSync(dir, { recursive: true, force: true });
  }
});
