import { test, expect, type Page } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { freePorts } from "./ports";
import { chooseWritingAndGames } from "./onboarding";
import { freshGame, line } from "../shared/game.ts";
import type { Project } from "../shared/model.ts";
import { audioKind } from "../shared/voice.ts";

// A microphone that beeps. Other browsers have no such switch.
test.skip(({ browserName }) => browserName !== "chromium");
test.use({
  permissions: ["microphone"],
  launchOptions: {
    executablePath: process.env.PW_BROWSER,
    args: [
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
    ],
  },
});

const [port, bridgePort] = await freePorts(2);
const url = `http://127.0.0.1:${bridgePort}/`;
const password = crypto.randomUUID();
let dir = "";
let processes: ChildProcess[] = [];
test.beforeEach(async ({ page }) => {
  dir = mkdtempSync(join(tmpdir(), "orchard-takes-"));
  writeFileSync(join(dir, "project.godot"), "config_version=5");
  const token = crypto.randomUUID();
  const env = {
    ...process.env,
    WRITER_BRIDGE_TOKEN: token,
    WRITER_APP_TOKEN: token,
    WRITER_APP_ID: "testserver",
    SCRIPT_ORCHARD_GODOT_DIR: dir,
    PORT: String(port),
    HOST: "127.0.0.1",
    WRITER_PORT: String(port),
    BRIDGE_PORT: String(bridgePort),
    SEED_PATH: "",
    OLLAMA_URL: "http://127.0.0.1:1",
    WRITER_PASSWORD: password,
    DATA_DIR: dir,
    SECURE_COOKIE: "false",
  };
  processes = ["server/main.ts", "bridge.mjs"].map((f) =>
    spawn(process.execPath, [f], { env, stdio: ["ignore", "pipe", "inherit"] }),
  );
  await Promise.all(processes.map((p) => once(p.stdout!, "data")));
  await page.goto(url);
  await page.getByLabel("Workspace password").fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await chooseWritingAndGames(page);
  await expect(
    page.getByRole("textbox", { name: "Scene text" }).first(),
  ).toBeVisible();
});
test.afterEach(async () => {
  await Promise.all(
    processes.map(async (p) => {
      if (p.exitCode !== null) return;
      p.kill();
      await once(p, "exit");
    }),
  );
  rmSync(dir, { recursive: true, force: true });
});

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
async function project(page: Page): Promise<{ project: Project; rev: number }> {
  return (await page.request.get(url + "api/project")).json();
}
/** Saves two spoken lines and opens the first with its details. */
async function openLines(page: Page, change?: (p: Project) => void) {
  const { project: p, rev } = await project(page);
  const scene = p.acts[0].chapters[0].scenes[0].id;
  p.game = {
    ...freshGame(),
    lines: [
      { ...line(scene), id: "line-ada", speaker: "Ada", text: "Lift the lamp" },
      { ...line(scene), id: "line-rin", speaker: "Rin", text: "Mind the step" },
    ],
  };
  change?.(p);
  const saved = await page.request.put(url + "api/project", {
    headers: { "X-Writer": "1" },
    data: { project: p, rev, label: "Import" },
  });
  expect(saved.ok()).toBe(true);
  await page.reload();
  await button(page, "Game").click();
  await button(page, "Line details").click();
}
const select = (page: Page, speaker: string) =>
  page
    .locator(".line-list")
    .getByRole("button", { name: new RegExp(speaker) })
    .click();
const showDirection = (page: Page) =>
  page.getByText("Direction and entry point", { exact: true }).click();
async function sound(page: Page, id: string) {
  const { project: p } = await project(page);
  const audio = p.game!.lines.find((l) => l.id === id)!.audio;
  if (!audio) return;
  if (audio.startsWith("data:"))
    return {
      audio,
      bytes: new Uint8Array(Buffer.from(audio.split(",")[1], "base64")),
    };
  const response = await page.request.get(
    url + "api/media/" + audio.replace("media:", ""),
  );
  expect(response.ok()).toBe(true);
  return { audio, bytes: new Uint8Array(await response.body()) };
}
/** Seconds of 16-bit mono sound in a WAV made by the app, and if it is silent. */
function wav(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let peak = 0;
  for (let i = 44; i + 1 < bytes.length; i += 2)
    peak = Math.max(peak, Math.abs(view.getInt16(i, true)));
  return { seconds: (bytes.length - 44) / view.getUint32(28, true), peak };
}

test("a take is kept on the line where it began, also after a failed upload", async ({
  page,
}) => {
  await openLines(page);
  await showDirection(page);
  await button(page, "Record take").click();
  await expect(button(page, "Stop recording")).toBeVisible();
  await page.waitForTimeout(1500);
  await select(page, "Rin");
  await expect(page.getByLabel("Spoken line")).toHaveValue("Mind the step");
  await expect
    .poll(async () => !!(await sound(page, "line-ada")), { timeout: 15000 })
    .toBe(true);
  const first = (await sound(page, "line-ada"))!;
  expect(audioKind(first.bytes)).toBe("wav");
  const { seconds, peak } = wav(first.bytes);
  expect(seconds).toBeGreaterThan(1);
  expect(seconds).toBeLessThan(6);
  expect(peak).toBeGreaterThan(500);
  expect(await sound(page, "line-rin")).toBeUndefined();
  const { project: p } = await project(page);
  expect(p.game!.lines[0].recording).toBe("Recorded");

  // Now the server cannot be reached while the writer is already elsewhere.
  await page.route("**/api/media?title=*", (route) => route.abort());
  await showDirection(page);
  await button(page, "Record take").click();
  await expect(button(page, "Stop recording")).toBeVisible();
  await page.waitForTimeout(700);
  await select(page, "Ada");
  await showDirection(page);
  const alert = page.getByRole("alert").filter({ hasText: "Rin · “Mind the" });
  await expect(alert).toBeVisible();
  // Another recording would replace the only copy of this one.
  await expect(button(page, "Record take")).toBeDisabled();
  const leaving = page.waitForEvent("dialog");
  await page.close({ runBeforeUnload: true });
  const dialog = await leaving;
  expect(dialog.type()).toBe("beforeunload");
  await dialog.dismiss();
  await button(page, "Try again").click();
  await expect(alert).toBeVisible();
  await page.unroute("**/api/media?title=*");
  await button(page, "Try again").click();
  await expect(alert).toHaveCount(0);
  await expect
    .poll(async () => !!(await sound(page, "line-rin")), { timeout: 15000 })
    .toBe(true);
  expect((await sound(page, "line-ada"))!.audio).toBe(first.audio);
  await expect(button(page, "Record take")).toBeEnabled();
});

test("sync reports recordings and converts what Godot cannot play", async ({
  page,
}) => {
  // A second of sound in the format the browser records. Older projects hold
  // such takes in the project itself.
  const old: string = await page.evaluate(async () => {
    const context = new AudioContext();
    const tone = context.createOscillator();
    const out = context.createMediaStreamDestination();
    tone.connect(out);
    tone.start();
    const recorder = new MediaRecorder(out.stream, { mimeType: "audio/webm" });
    const parts: Blob[] = [];
    recorder.ondataavailable = (e) => parts.push(e.data);
    recorder.start();
    await new Promise((done) => setTimeout(done, 1000));
    await new Promise((done) => {
      recorder.onstop = done;
      recorder.stop();
    });
    return new Promise((done) => {
      const reader = new FileReader();
      reader.onload = () => done(String(reader.result));
      reader.readAsDataURL(new Blob(parts, { type: "audio/webm" }));
    });
  });
  await openLines(page, (p) => {
    p.game!.lines[0].audio = old;
    p.game!.lines[0].recording = "Recorded";
  });
  expect(audioKind((await sound(page, "line-ada"))!.bytes)).toBe("webm");
  await button(page, "Deliver").click();
  await page.locator(".tabs").getByText("Export").click();
  const sync = page.locator(".game-sync");
  const run = async () => {
    await button(page, "Sync to Godot").click();
    await button(page, "Replace files").click();
    await expect(sync.getByRole("status")).toHaveText(
      "Synced 2 lines to res://script_orchard_generated/game.json · 1 recording",
    );
  };
  await run();
  const problem = sync.getByRole("alert");
  await expect(problem).toContainText("Godot plays WAV, Ogg Vorbis and MP3");
  await expect(problem).toContainText("Ada");
  await expect(problem).toContainText("Lift the lamp");
  await button(page, "Convert to WAV").click();
  await expect(sync.getByRole("status")).toHaveText(
    "Converted 1 recording to WAV. Sync again to update Godot.",
  );
  await expect(problem).toHaveCount(0);
  await run();
  await expect(problem).toHaveCount(0);
  const file = readFileSync(
    join(dir, "script_orchard_generated/vo/line-ada.default.wav"),
  );
  expect(audioKind(new Uint8Array(file))).toBe("wav");
  expect(wav(new Uint8Array(file)).peak).toBeGreaterThan(500);
  // A recording that cannot be read stops the sync and names the line.
  const before = readFileSync(
    join(dir, "script_orchard_generated/game.json"),
    "utf8",
  );
  const { project: p, rev } = await project(page);
  p.game!.lines[1].audio = "media:" + "0".repeat(32);
  p.game!.lines[1].text = "Mind the gap";
  await page.request.put(url + "api/project", {
    headers: { "X-Writer": "1" },
    data: { project: p, rev, label: "Import" },
  });
  await page.reload();
  await button(page, "Sync to Godot").click();
  await button(page, "Replace files").click();
  await expect(sync.getByRole("status")).toContainText("Mind the gap");
  expect(
    readFileSync(join(dir, "script_orchard_generated/game.json"), "utf8"),
  ).toBe(before);
});
