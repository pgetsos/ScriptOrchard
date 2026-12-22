import { freePorts } from "./ports";
import { chooseWritingAndGames } from "./onboarding";
import { test, expect } from "@playwright/test";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [port, bridgePort] = await freePorts(2);
test("bridge, live editing, comments, planning, game tools and projects", async ({
  page,
  browser,
}) => {
  const password = crypto.randomUUID(),
    dir = mkdtempSync(join(tmpdir(), "nw-studio-")),
    url = `http://127.0.0.1:${bridgePort}/`;
  const env = {
    ...process.env,
    SCRIPT_ORCHARD_GODOT_DIR: "",
    PORT: String(port),
    HOST: "127.0.0.1",
    WRITER_PORT: String(port),
    BRIDGE_PORT: String(bridgePort),
    SEED_PATH: "",
    WRITER_PASSWORD: password,
    DATA_DIR: dir,
    SECURE_COOKIE: "false",
  };
  const processes = ["server/main.ts", "bridge.mjs"].map((f) =>
    spawn(process.execPath, [f], { env, stdio: ["ignore", "pipe", "inherit"] }),
  );
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const btn = (name: string) => page.getByRole("button", { name, exact: true });
  const title = (name: string) => page.getByTitle(name, { exact: true });
  const input = (name: string) => page.getByLabel(name, { exact: true });
  const shot = async (name: string) => {
    if (process.env.QA_SHOTS)
      await page.screenshot({
        path: join(process.env.QA_SHOTS, name + ".png"),
      });
  };
  const peer = await browser.newPage();
  try {
    await Promise.all(processes.map((p) => once(p.stdout, "data")));
    expect(
      (
        await page.request.get(url + "api/providers", {
          headers: { "X-Writer": "1" },
        })
      ).status(),
    ).toBe(401);
    for (const client of [page, peer]) {
      await client.goto(url);
      await client.getByLabel("Workspace password").fill(password);
      await client.getByText("Sign in", { exact: true }).click();
      if (client === page) await chooseWritingAndGames(client);
      await expect(client.getByLabel("Scene text")).toBeVisible();
    }
    const editor = input("Scene text");
    await editor.fill("Test sentence about a lantern.");
    await expect(peer.getByLabel("Scene text")).toContainText("lantern", {
      timeout: 9000,
    });
    await editor.press("End");
    await expect(peer.locator(".peer")).toHaveCount(1, { timeout: 6000 });
    await peer.close();
    await editor.press("Control+a");
    await btn("Comment").click();
    await page.getByPlaceholder("Add a comment").fill("Light source");
    await btn("Post").click();
    await expect(editor.locator(".annotation")).toContainText("lantern");
    await btn("Resolve").click();
    await title("Scene comments").click();
    await editor.press("Control+a");
    await btn("Edit selection").click();
    await input("Prompt preset").selectOption("Make funnier");
    await page.getByText("Save or manage prompts").click();
    await page.getByPlaceholder("Prompt name").fill("Dry wit");
    await btn("Save as new prompt").click();
    await input("Instruction").fill(
      "Rewrite the selection in four words. Include the word lantern.",
    );
    if (process.env.TEST_BRIDGE) {
      const model = input("Generation model");
      await expect(model.locator("option", { hasText: "ChatGPT" })).toHaveCount(
        1,
        { timeout: 25000 },
      );
      await model.selectOption("ChatGPT · Codex");
      if (process.env.TEST_MODEL) {
        await btn("Compare models").click();
        await expect(
          page.getByRole("checkbox", {
            name: process.env.TEST_MODEL,
            exact: true,
          }),
        ).toBeChecked();
      }
      await btn("Generate").click();
      await expect(input("Suggestion 1")).toHaveValue(/lantern/i, {
        timeout: 60000,
      });
      if (process.env.TEST_MODEL)
        await expect(input("Suggestion 2")).toHaveValue(/.+/, {
          timeout: 60000,
        });
      await shot("compare");
      await btn("Save as snippet").first().click();
      await btn("Accept").first().click();
      await expect(editor).toContainText(/lantern/i);
    } else await title("Close suggestions").click();
    if (process.env.TEST_MODEL) {
      await title("Toggle scene summary").click();
      await page.getByLabel(/Draft a local summary/).check();
      await editor.fill(
        "Mira and Leo are preparing for a festival. They discover an old map.",
      );
      await btn("Use summary").click({ timeout: 60000 });
      await expect(page.locator(".summary textarea")).toHaveValue(/.+/);
    }
    await btn("Codex").click();
    await btn("New entry").click();
    await input("Name").fill("Mira");
    await btn("Create entry").click();
    await page.getByRole("tab", { name: "AI & sharing" }).click();
    await page.getByLabel(/Share this entry/).check();
    await page.getByRole("tab", { name: "Overview" }).click();
    await btn("Add field").click();
    await page.getByPlaceholder("Field name").fill("Trait");
    await page.getByPlaceholder("Field value").fill("Curious");
    await page.getByRole("tab", { name: "Arc" }).click();
    await btn("Add turning point").click();
    await page
      .getByPlaceholder("What changes here?")
      .fill("Becomes friends with Leo.");
    await expect(page.locator(".entry-card").first()).toContainText("Mira");
    await btn("Board").click();
    await title("New scene").first().click();
    await btn("Add summary").last().click();
    await page.getByPlaceholder("Scene summary").last().fill("A festival.");
    await page.getByText("Scene details").last().click();
    await page
      .getByLabel("Location", { exact: true })
      .last()
      .fill("Town square");
    await shot("board");
    await btn("Manuscript").click();
    await title("Split editor").click();
    const splitScene = input("Second scene text");
    await splitScene.fill("Two sisters arrive.");
    await splitScene.press("End");
    await page.keyboard.type(" @mir");
    await expect(
      page.getByRole("listbox", { name: "Codex suggestions" }),
    ).toContainText("Mira");
    await splitScene.press("Tab");
    await expect(splitScene.locator("[data-codex]")).toHaveText("Mira");
    // The second editor marks and corrects mistakes too.
    await splitScene.fill("Teh sisters arrive.");
    await splitScene.locator(".proof-mark").click({ button: "right" });
    await page.getByRole("menuitem", { name: "The", exact: true }).click();
    await expect(splitScene).toHaveText("The sisters arrive.");
    await expect(splitScene.locator(".proof-mark")).toHaveCount(0);
    await splitScene.fill("Two sisters arrive.");
    await expect(btn("Saved")).toBeVisible();
    await splitScene.focus();
    await page.keyboard.press("Control+a");
    await btn("Assistant").click();
    await input("Message").fill("Rephrase this line.");
    await btn("Use Codex or Claude manually").click();
    await input("Paste reply").fill("**Both** sisters arrive.");
    await btn("Save reply to chat").click();
    await btn("Replace selection").click();
    await expect(splitScene.locator("strong")).toHaveText("Both");
    await expect(input("Scene text")).not.toContainText("Both");
    await expect(splitScene).toBeFocused();
    await page.keyboard.press("Control+z");
    await expect(splitScene).toHaveText("Two sisters arrive.");
    await title("Close assistant").click();
    await expect(btn("Saved")).toBeVisible();
    await title("Split editor").click();
    await btn("Review").click();
    await page.getByPlaceholder("Find text").fill("sisters");
    await page.getByPlaceholder("Replace with").fill("brothers");
    await btn("Replace all (1)").click();
    await expect(
      page.locator(".toast").getByText("Replaced 1 match"),
    ).toBeVisible();
    await btn("Game").click();
    await btn("Design").click();
    await btn("State").click();
    await btn("New variable").click();
    await input("Variable name").fill("Trust");
    await input("Type").selectOption("Friendship");
    await btn("Quests").click();
    await btn("New quest").click();
    await input("Quest title").fill("Arrival");
    await btn("Write").click();
    await btn("Dialogue").click();
    await btn("New dialogue").click();
    await btn("Line details").click();
    await input("Speaker").fill("Mira");
    await input("Spoken line").fill("Welcome");
    await btn("New dialogue").click();
    await input("Speaker").fill("Rowan");
    await input("Spoken line").fill("Come in");
    await btn("Mira Welcome").click();
    await btn("Add choice").click();
    await input("Player response").fill("Thank you");
    await page
      .getByLabel("Next line")
      .selectOption({ label: "Rowan · Come in" });
    await page.getByLabel("Complete quest").selectOption({ label: "Arrival" });
    await page.getByText(/Conditions \(0\)/).click();
    await btn("Add effect").click();
    await shot("game");
    await btn("Flowchart").click();
    await expect(page.locator(".map svg path[marker-end]")).toHaveCount(1);
    expect(
      (await page.locator(".node button svg").first().boundingBox())!.width,
    ).toBeLessThan(30);
    await shot("flow");
    await btn("Playtest").click();
    await btn("Play").click();
    await btn("Thank you").click();
    await expect(page.getByText("Arrival · Complete")).toBeVisible();
    await btn("Deliver").click();
    await btn("Localization").click();
    await page
      .getByLabel(/^Translation /)
      .first()
      .fill("Bienvenue");
    await page.locator(".tabs").getByText("Export").click();
    await expect(page.getByText("Connect a Godot project")).toBeVisible();
    await expect(btn("Sync to Godot")).toHaveCount(0);
    for (const name of ["Game JSON", "Dialogue CSV"]) {
      const download = page.waitForEvent("download");
      await btn(name).click();
      expect(readFileSync(await (await download).path(), "utf8")).toContain(
        "Bienvenue",
      );
    }
    await expect(btn("Saved")).toBeVisible();
    await page.reload();
    // The address keeps the place, so a reload returns to Game → Export.
    await expect(page.getByText("Connect a Godot project")).toBeVisible();
    await btn("Write").click();
    await btn("Dialogue").click();
    await btn("Mira Welcome").click();
    await expect(
      page.getByRole("textbox", { name: "Spoken line" }),
    ).toHaveValue("Welcome");
    await btn("Projects").click();
    await btn("New project").click();
    await page.getByPlaceholder("New project title").fill("Sequel");
    await page.getByLabel(/Join this universe/).check();
    await btn("Create project").click();
    await expect(btn("Sequel")).toBeVisible();
    await btn("Codex").click();
    await expect(page.locator(".entry-card").first()).toContainText("Mira");
    await page.locator(".entry-card").first().click();
    await expect(page.getByPlaceholder("Field value")).toHaveValue("Curious");
    await page.getByRole("tab", { name: "Arc" }).click();
    await expect(page.getByPlaceholder("What changes here?")).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    await Promise.all(
      processes.map(async (p) => {
        if (p.exitCode === null) {
          const exited = once(p, "exit");
          p.kill();
          await exited;
        }
      }),
    );
    rmSync(dir, { recursive: true, force: true });
  }
});
