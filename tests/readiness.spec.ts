import { freePorts } from "./ports";
import { chooseWritingAndGames } from "./onboarding";
import { test, expect } from "@playwright/test";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { choice, line, freshGame } from "../shared/game.ts";
import { conversation, parseBook } from "../shared/storyboard.ts";
import type { Project } from "../shared/model.ts";

const [port] = await freePorts(1);

test("delivery findings, screenplay cues and storyboard review preserve source and staging", async ({
  page,
}) => {
  const dir = mkdtempSync(join(tmpdir(), "orchard-readiness-"));
  const password = crypto.randomUUID();
  const url = `http://127.0.0.1:${port}/`;
  const server = spawn(process.execPath, ["server/main.ts"], {
    env: {
      ...process.env,
      PORT: String(port),
      HOST: "127.0.0.1",
      SEED_PATH: "",
      DATA_DIR: dir,
      WRITER_PASSWORD: password,
      SECURE_COOKIE: "false",
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const field = (name: string) => page.getByLabel(name, { exact: true });
  const command = async (name: string) => {
    await page.keyboard.press("Control+k");
    const input = page.locator("dialog.palette input");
    await input.fill(name);
    await input.press("Enter");
    await expect(input).toHaveCount(0);
  };
  const dashboard = async () => {
    await command("Readiness");
    await expect(
      page.getByRole("heading", { name: "Production readiness" }),
    ).toBeVisible();
  };
  const snapshot = async (): Promise<{ project: Project; rev: number }> => {
    const response = await page.request.get(url + "api/project");
    expect(response.ok()).toBe(true);
    return response.json();
  };
  const shot = async (name: string) => {
    if (process.env.QA_SHOTS)
      await page.screenshot({
        path: join(process.env.QA_SHOTS, name + ".png"),
      });
  };
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(err.message));
  try {
    await once(server.stdout, "data");
    await page.goto(url);
    await field("Workspace password").fill(password);
    await button("Sign in").click();
    await chooseWritingAndGames(page);
    const editor = page.getByRole("textbox", { name: "Scene text" }).first();
    await expect(editor).toBeVisible();
    const data = await snapshot(),
      scene = data.project.acts[0].chapters[0].scenes[0].id;
    const a = {
      ...line(scene),
      speaker: "Iris",
      text: "A train arrived.",
      entry: "station.start",
    };
    const b = { ...line(scene), speaker: "Abel", text: "Was it on time?" };
    a.choices.push({ ...choice(), text: "Continue", target: b.id });
    a.translations.fr = "Un train est arrivé.";
    const g = freshGame();
    g.lines = [a, b];
    g.scenarios = [
      {
        id: "walk",
        title: "At the station",
        start: a.id,
        path: [],
        expected: b.id,
      },
    ];
    data.project.game = g;
    const saved = await page.request.put(url + "api/project", {
      headers: { "X-Writer": "1" },
      data: { project: data.project, rev: data.rev },
    });
    expect(saved.ok()).toBe(true);
    await page.reload();
    await expect(editor).toBeVisible();

    await dashboard();
    const findings = page.getByRole("list", { name: "Readiness findings" });
    await expect(findings).toContainText("Unexpected destination");
    await shot("readiness");
    await field("Filter readiness findings").fill("Abel");
    await expect(findings).not.toContainText("Unexpected destination");
    await findings
      .getByRole("button", { name: /No audio attached/ })
      .first()
      .click();
    await expect(field("Find recordings")).toHaveValue(b.id);
    await expect(
      page.getByRole("combobox", { name: "Recording language", exact: true }),
    ).toHaveValue("");
    await dashboard();
    await findings
      .getByRole("button", { name: /Translation missing/ })
      .filter({ hasText: "Abel" })
      .click();
    await expect(
      page.getByRole("textbox", { name: /^Translation / }),
    ).toHaveCount(1);
    await dashboard();
    await findings
      .getByRole("button", { name: /Unexpected destination/ })
      .click();
    await expect(field("Test name")).toHaveValue("At the station");

    await command("Cutscenes");
    const source = page.getByRole("group", { name: "Storyboard source" });
    await source.getByRole("button", { name: "Manuscript" }).click();
    await button("Draft screenplay").click();
    const script = field("Screenplay draft");
    await script.fill("WAIT: -1");
    await expect(button("Create conversation")).toBeDisabled();
    await expect(page.locator("#script-errors")).toContainText("positive wait");
    await script.fill("");
    await field("Cue type").selectOption("CAMERA");
    await field("Cue value").fill("Wide");
    await button("Insert cue").click();
    await expect(script).toHaveValue("CAMERA: Wide");
    await field("Screenplay speaker").fill("Iris");
    await field("Screenplay emotion").fill("hopeful");
    await button("Insert speaker").click();
    await expect(script).toHaveValue("CAMERA: Wide\nIris [hopeful]: ");
    await script.pressSequentially("Look!");
    const preview = page.locator(".desk-preview li button");
    await expect(preview).toContainText("Look!");
    await preview.click();
    await expect(script).toBeFocused();
    expect(
      await script.evaluate(
        (e: HTMLTextAreaElement) => e.selectionEnd - e.selectionStart,
      ),
    ).toBeGreaterThan(0);
    await field("Sync scrolling").uncheck();
    await shot("screenplay-desk");
    await page.setViewportSize({ width: 390, height: 844 });
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
      )
      .toBeLessThanOrEqual(1);
    await page.setViewportSize({ width: 1440, height: 940 });
    await button("Create conversation").click();
    await expect(page.locator(".cut-preview")).toContainText("Look!");
    await expect(button("Saved")).toBeVisible();
    expect(
      (await snapshot()).project.game!.lines.at(-1)?.sequence?.[0].kind,
    ).toBe("Camera");

    await button("Update storyboard").click();
    const { book } = conversation(g, a.id, new Map());
    book.shots[0].text = "A train departed.";
    book.shots[0].zoom = 2;
    await field("Storyboard (.json)").setInputFiles({
      name: "review.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(book)),
    });
    const review = page.locator(".review-lines");
    await expect(review.locator("ins")).toContainText("departed");
    await expect(review.locator("del")).toContainText("arrived");
    await button("Keep project wording").click();
    await expect(review).toContainText("0 to review");
    await review.locator("summary").click();
    await button("Review again").click();
    await shot("storyboard-review");
    await button("Use storyboard wording").click();
    await expect(review).toHaveCount(0);
    await expect(page.locator(".cut-preview")).toContainText(
      "A train departed.",
    );
    await page.locator(".toast-undo").last().click();
    await expect(review).toContainText("1 to review");
    await dashboard();
    await findings.getByRole("button", { name: /External edit/ }).click();
    await expect(page.locator("#cut-shot-0")).toBeVisible();
    await page.getByRole("button", { name: /Apply safe edits/ }).click();
    await button("Cancel").click();
    await expect(review).toContainText("1 to review");
    await page.getByRole("button", { name: /Apply safe edits/ }).click();
    await button("Apply edits").click();
    await expect(review).toHaveCount(0);
    await page.getByText("Exchange history", { exact: true }).click();
    await expect(page.locator(".cut-history")).toContainText("Updated shot 1");
    const downloaded = page.waitForEvent("download");
    await button("Download storyboard").click();
    const output = parseBook(
      readFileSync(await (await downloaded).path(), "utf8"),
    );
    expect(output.shots[0]).toMatchObject({
      text: "A train departed.",
      zoom: 2,
      orchardLine: a.id,
      go: book.shots[0].go,
    });
    await expect
      .poll(async () => (await snapshot()).project.game!.lines[0].text)
      .toBe("A train departed.");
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
