import { freePorts } from "./ports";
import { chooseWritingAndGames } from "./onboarding";
import { test, expect } from "@playwright/test";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [port, bridgePort] = await freePorts(2);
test("permissions, offline sync, world timeline, memory and voice tools", async ({
  page,
  browser,
}) => {
  const password = crypto.randomUUID(),
    dir = mkdtempSync(join(tmpdir(), "nw-studio-")),
    url = `http://127.0.0.1:${bridgePort}/`;
  writeFileSync(join(dir, "project.godot"), "config_version=5");
  const bridgeToken = crypto.randomUUID();
  const env = {
    WRITER_BRIDGE_TOKEN: bridgeToken,
    WRITER_APP_TOKEN: bridgeToken,
    WRITER_APP_ID: "testserver",
    ...process.env,
    SCRIPT_ORCHARD_GODOT_DIR: dir,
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

  const headers = { "X-Writer": "1" };
  try {
    await Promise.all(processes.map((p) => once(p.stdout, "data")));
    const direct = `http://127.0.0.1:${port}/api/`;
    expect((await page.request.get(direct + "bridge-check")).status()).toBe(
      401,
    );
    expect(
      (
        await page.request.post(direct + "login", {
          headers,
          data: { password },
        })
      ).status(),
    ).toBe(401);
    expect(
      (
        await page.request.get(direct + "backup", {
          headers: { Authorization: "Bearer " + bridgeToken },
        })
      ).status(),
    ).toBe(401);
    expect((await page.request.get(url + "api/bridge-check")).status()).toBe(
      200,
    );
    await page.goto(url);
    await input("Workspace password").fill(password);
    await btn("Sign in").click();
    await chooseWritingAndGames(page);
    await expect(input("Scene text")).toBeVisible();
    const cookie = (await page.context().cookies()).find(
      (c) => c.name === "nw_session_testserver",
    )!;
    expect(cookie.expires - Date.now() / 1000).toBeGreaterThan(29 * 86400);
    const post = (path: string, data: object) =>
      page.request.post(url + "api/" + path, { data, headers });
    const user = {
      name: "tester",
      role: "viewer",
      password: crypto.randomUUID(),
    };
    expect((await post("accounts", user)).ok()).toBe(true);
    const viewer = await browser.newContext();
    expect(
      (
        await viewer.request.post(url + "api/login", { headers, data: user })
      ).ok(),
    ).toBe(true);
    for (const path of ["accounts", "projects", "chat"])
      expect(
        (
          await viewer.request.post(url + "api/" + path, { headers, data: {} })
        ).status(),
      ).toBe(403);
    expect(
      (
        await viewer.request.put(url + "api/project", { headers, data: {} })
      ).status(),
    ).toBe(403);
    expect((await viewer.request.get(url + "api/pdf")).ok()).toBe(true);
    expect(
      (
        await viewer.request.get(url + "api/godot-status", { headers })
      ).status(),
    ).toBe(403);
    expect(
      await (
        await viewer.request.get(url + "api/providers", { headers })
      ).json(),
    ).toEqual({ bridge: false });
    const branch = (
      await (
        await post("projects", { title: "Alternative", branch: true })
      ).json()
    ).id;
    const other = { ...headers, "X-Project": branch };
    expect(
      (
        await viewer.request.get(url + "api/project", { headers: other })
      ).status(),
    ).toBe(403);
    expect(
      (await (await viewer.request.get(url + "api/projects")).json()).length,
    ).toBe(1);
    await post("accounts", {
      name: user.name,
      project: branch,
      permission: "editor",
    });
    const copy = await (
      await viewer.request.get(url + "api/project", { headers: other })
    ).json();
    expect(copy.user.role).toBe("editor");
    expect(
      (
        await viewer.request.put(url + "api/project", {
          headers: other,
          data: copy,
        })
      ).status(),
    ).toBe(200);
    await post("accounts", {
      name: user.name,
      project: branch,
      permission: "none",
    });
    expect(
      (
        await viewer.request.get(url + "api/history", { headers: other })
      ).status(),
    ).toBe(403);
    expect(
      (await post("accounts", { name: user.name, remove: true })).ok(),
    ).toBe(true);
    expect((await viewer.request.get(url + "api/epub")).status()).toBe(401);
    await viewer.close();
    await input("Scene text").fill(
      "A lighthouse keeper carries the brass lantern.",
    );
    await expect(btn("Saved")).toBeVisible();
    await btn("Drafts").click();
    await btn("Track changes").click();
    await input("Scene text").fill("Different ending");
    await btn("Review edits").click();
    await btn("Reject changes").click();
    await title("Close").click();
    await expect(input("Scene text")).toContainText("lighthouse");
    await btn("Board").click();
    await btn("Corkboard").click();
    await expect(btn("Move card 1.1 · Planned")).toBeVisible();
    await btn("World").click();
    await btn("Add event").click();
    await input("Event title").fill("Winter tide");
    await expect(page.locator(".lane-event")).toContainText("Winter tide");
    await btn("Codex").click();
    await btn("Templates").click();
    await btn("New template").click();
    await input("Template name").fill("Captain");
    await input("Field names, separated by commas").fill("Crew, Boat");
    await btn("New entry").click();
    await input("Name").fill("Vi");
    await page.getByLabel("Entry template").selectOption({ label: "Captain" });
    await btn("Create entry").click();
    await expect(page.getByPlaceholder("Field name").first()).toHaveValue(
      "Crew",
    );
    await page.getByRole("tab", { name: "Arc" }).click();
    await input("Voice profile").fill("Soft and slow");
    await btn("Add learned fact").click();
    await btn("Review").click();
    await input("Daily word goal").fill("300");
    await page.getByPlaceholder("Find text").fill("light.*keeper");
    await page.getByLabel("Regular expression").check();
    await expect(page.getByText("1 match", { exact: true })).toBeVisible();
    await page
      .getByText("Pacing, repeated phrases and character appearances")
      .click();
    await expect(page.getByText("Appearance heatmap")).toBeVisible();
    await page
      .getByText("Pacing, repeated phrases and character appearances")
      .click();
    await page.getByPlaceholder("Search by meaning").fill("lantern");
    await title("Search story memory").click();
    await expect(
      page.getByText(/Semantic matches|Keyword fallback/),
    ).toBeVisible({ timeout: 30000 });
    if (process.env.TEST_MEMORY)
      await expect(page.getByText("Semantic matches")).toBeVisible();
    await expect(page.locator("button.event").first()).toContainText(
      "lighthouse",
    );
    await btn("Game").click();
    await btn("New dialogue").click();
    await btn("Line details").click();
    await input("Speaker").fill("Vi");
    await input("Spoken line").fill("Look up");
    await page.getByText(/Voice acting ·/).click();
    await input("Emotion").fill("Curious");
    await page.getByLabel("Recording status").selectOption("Scheduled");
    await btn("Add choice").click();
    await input("Player response").fill("Watch");
    await btn("Flowchart").click();
    await page.getByRole("button", { name: /^Move Vi · / }).press("ArrowRight");
    await page.locator(".node button").last().click();
    await page.locator(".node button").nth(1).click();
    await expect(page.getByText(/Loop returns to/)).toBeVisible();
    await btn("Deliver").click();
    await page.locator(".tabs").getByText("Export").click();
    await btn("Sync to Godot").click();
    await btn("Replace files").click();
    await expect(
      page.getByText(
        /Synced 1 line to res:\/\/script_orchard_generated\/game\.json/,
      ),
    ).toBeVisible();
    expect(
      JSON.parse(
        readFileSync(
          join(dir, "script_orchard_generated", "game.json"),
          "utf8",
        ),
      ).lines[0].text,
    ).toBe("Look up");
    await btn("Write").click();
    await btn("Cutscenes").click();
    await btn("Conversation").click();
    await btn("Send to Godot").click();
    await btn("Write storyboard").click();
    await expect(page.getByText(/Saved storyboard.json/)).toBeVisible();
    const storyboard = join(dir, "script_orchard_generated", "storyboard.json");
    const external = JSON.parse(readFileSync(storyboard, "utf8"));
    external.shots[0].text = "Look outside";
    external.shots[0].zoom = 2;
    writeFileSync(storyboard, JSON.stringify(external));
    await btn("Load from Godot").click();
    await expect(
      page.locator("summary").filter({ hasText: /External edit/ }),
    ).toBeVisible();
    writeFileSync(storyboard, JSON.stringify(external, null, 2));
    await btn("Send to Godot").click();
    await btn("Write storyboard").click();
    await expect(page.getByText(/Storyboard changed/)).toBeVisible();
    await btn("Load from Godot").click();
    await expect(page.getByText(/Loaded the staged copy/)).toBeVisible();
    await btn("Use storyboard wording").click();
    await expect(btn("Saved")).toBeVisible();
    await btn("Send to Godot").click();
    await btn("Write storyboard").click();
    await expect(page.getByText(/Saved storyboard.json/)).toBeVisible();
    expect(JSON.parse(readFileSync(storyboard, "utf8")).shots[0].zoom).toBe(2);
    expect(
      JSON.parse(readFileSync(storyboard + ".previous", "utf8")).shots[0].text,
    ).toBe("Look outside");
    await btn("Playtest").click();
    await btn("Routes").click();
    await btn("Simulate routes").click();
    await expect(page.getByText(/1 trapped states/)).toBeVisible();
    await btn("Design").click();
    await btn("Story map").click();
    await expect(btn("Edit line")).toBeVisible();
    await btn("Playtest").click();
    await btn("Play").click();
    await btn("Watch").click();
    await expect(page.getByText(/1 \/ 1 choices/)).toBeVisible();

    await btn("Workshop").click();
    await btn("New assistant").click();
    await input("Assistant name").fill("Comedy");
    await input("Role and instructions").fill("Use dry wit");
    if (process.env.TEST_MODEL || process.env.TEST_BRIDGE) {
      if (process.env.TEST_BRIDGE)
        await input("Worker model").selectOption("ChatGPT · Codex");
      await input("Scene task").fill("Answer only with the word Lantern.");
      await btn("Preview context").click();
      await expect(btn("Close context")).toBeVisible();
      await btn("Close context").click();
      await btn("Queue all scenes").click();
      if (process.env.TEST_BRIDGE) await btn("Send").click();
      await expect(page.getByText("Generation queue · 1")).toBeVisible();
      await btn("Manuscript").click();
      await page.reload();
      await expect(input("Scene text")).toBeVisible();
      await btn("World").click();
      await btn("Workshop").click();
      await expect(input("Generated draft")).toHaveValue(/.+/, {
        timeout: 65000,
      });
      await btn("Save to snippets").click();
    }
    await btn("Manuscript").click();
    await btn("Settings").click();
    await btn("Project").click();
    await page.getByText("Offline writing", { exact: true }).click();
    const phrase = crypto.randomUUID();
    await input("Offline passphrase").fill(phrase);
    await btn("Enable offline writing").click();
    await expect(page.getByText(/enabled in this tab/)).toBeVisible({
      timeout: 15000,
    });
    await btn("Manuscript").click();
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await page.context().setOffline(true);
    await input("Scene text").fill("The tide carried the lantern away.");
    await expect(btn("Saved offline")).toBeVisible();
    await page.reload();
    await page.getByText("Open an offline copy").click();
    await input("Unlock offline passphrase").fill(phrase);
    await input("Unlock offline passphrase").press("Enter");
    await expect(input("Scene text")).toContainText("tide carried", {
      timeout: 15000,
    });
    await page.context().setOffline(false);
    await expect
      .poll(
        async () => {
          const { project } = await (
            await page.request.get(url + "api/workspace")
          ).json();
          return project.acts[0].chapters[0].scenes[0].body;
        },
        { timeout: 12000 },
      )
      .toContain("tide carried");
    await page.reload();
    await expect(input("Scene text")).toContainText("tide carried");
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
