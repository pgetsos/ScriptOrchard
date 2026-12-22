import { freePorts } from "./ports";
import { chooseWritingAndGames } from "./onboarding";
import { unzipSync } from "fflate";
import { writeFileSync } from "node:fs";
import { test, expect } from "@playwright/test";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { parseBook } from "../shared/storyboard.ts";

const [port] = await freePorts(1);

test("scene, dialogue and staged cutscene round trip", async ({
  page,
  browserName,
}, testInfo) => {
  const password = crypto.randomUUID(),
    dir = mkdtempSync(join(tmpdir(), "orchard-cuts-"));
  const server = spawn(process.execPath, ["server/main.ts"], {
    env: {
      ...process.env,
      PORT: String(port),
      HOST: "127.0.0.1",
      DATA_DIR: dir,
      SEED_PATH: "",
      WRITER_PASSWORD: password,
      SECURE_COOKIE: "false",
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const btn = (name: string) => page.getByRole("button", { name, exact: true });
  const field = (name: string) => page.getByLabel(name, { exact: true });
  const shot = async (name: string) => {
    expect(
      await page
        .locator(".game")
        .evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    if (process.env.QA_SHOTS)
      await page.screenshot({
        path: join(process.env.QA_SHOTS, name + ".png"),
      });
  };
  const download = async () => {
    const p = page.waitForEvent("download");
    await btn("Download storyboard").click();
    return parseBook(readFileSync(await (await p).path(), "utf8"));
  };
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    // Gecko can report a page-level scheduling diagnostic during generation.
    // Keep it in the report. Application warnings, errors and CSP events fail.
    if (
      browserName === "firefox" &&
      m.type() === "warning" &&
      m
        .text()
        .replace(/#\/main\/game\/cutscenes\/[a-f0-9-]{36}(?=" line: 0)/, "") ===
        `[JavaScript Warning: "The execution of microtasks on this page was reordered to avoid unsafe execution." {file: "http://127.0.0.1:${port}/" line: 0}]`
    ) {
      testInfo.annotations.push({
        type: "Firefox scheduling",
        description: m.text(),
      });
      return;
    }
    // WebKit explains the opener policy each time. Nothing here needs shared
    // memory, which is all that the missing header would bring.
    if (
      browserName === "webkit" &&
      /^This document is not cross-origin isolated because the Cross-Origin-Embedder-Policy header is missing/.test(
        m.text(),
      )
    )
      return;
    if (["error", "warning"].includes(m.type())) errors.push(m.text());
  });
  try {
    await once(server.stdout, "data");
    const url = `http://127.0.0.1:${port}/`;
    await page.addInitScript(() =>
      document.addEventListener("securitypolicyviolation", (e) =>
        console.error(e.violatedDirective),
      ),
    );
    await page.addInitScript(() => {
      const real = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        if (input === "/api/models") return Response.json(["Test model"]);
        if (input !== "/api/chat") return real(input, init);
        const request = JSON.parse(String(init?.body));
        if (
          request.scope !== "None" ||
          request.characters ||
          request.previous ||
          request.lore
        )
          throw Error("Unexpected context");
        const content = request.prompt.includes("Suggest staging")
          ? JSON.stringify({
              emotion: "curious",
              cues: [{ at: 0, kind: "Camera", value: "Pan left" }],
            })
          : "Nell [happy]: Hello!\nCAMERA: Wide\nRowan: Hi.";
        return new Response(
          JSON.stringify({ result: { content, sources: [] } }) + "\n",
        );
      };
    });
    await page.goto(url);
    await expect(page).toHaveURL(url);
    await expect(page).toHaveTitle("Script Orchard");
    await field("Workspace password").fill(password);
    await btn("Sign in").click();
    await chooseWritingAndGames(page);
    await field("Scene text").fill(
      "The train had gone.\nThe platform was empty.",
    );
    await btn("Game").click();
    await btn("Deliver").click();
    await page.locator(".tabs").getByText("Export", { exact: true }).click();
    await expect(
      page
        .locator("section")
        .filter({ has: btn("Open Cutscenes") })
        .getByRole("heading", { name: "Godot 4" }),
    ).toHaveCount(0);
    await btn("Open Cutscenes").click();
    await expect(
      page.getByRole("heading", { name: "Cutscene storyboard" }),
    ).toBeVisible();
    expect((await download()).shots.map((s) => s.text)).toEqual([
      "The train had gone.",
      "The platform was empty.",
    ]);
    await page.getByText("Copy as screenplay").click();
    await expect(field("Screenplay text")).toHaveValue(
      "NARRATE: The train had gone.\nNARRATE: The platform was empty.",
    );
    await btn("Dialogue").click();
    await btn("New dialogue").click();
    await btn("Line details").click();
    await field("Speaker").fill("Elara");
    await field("Spoken line").fill("I thought the last train had left.");
    await btn("Add choice").click();
    await field("Player response").fill("It has.");
    await btn("Create reply").click();
    await field("Speaker").fill("Rowan");
    await field("Spoken line").fill("Then why are you still here?");
    await field("Find speaker or line").fill("Elara");
    await expect(page.locator(".line-list button")).toHaveCount(1);
    await btn("Clear filters").click();
    await btn("Elara I thought the last train had left.").click();
    await shot("dialogue");
    await btn("Preview conversation in Cutscenes").click();
    await shot("cutscenes");
    const book = await download();
    expect(book.shots[0].routes).toMatchObject([
      { label: "It has.", flag: "", equals: "", dest: book.shots[1].uid },
    ]);
    await btn("Update storyboard").click();
    const file = field("Storyboard (.json)");
    const load = async (text: string) =>
      file.setInputFiles({
        name: "station.json",
        mimeType: "application/json",
        buffer: Buffer.from(text),
      });
    await load("{}");
    await expect(page.getByRole("alert")).toBeVisible();
    await expect(btn("Download storyboard")).toBeDisabled();
    await load(
      JSON.stringify({
        version: 1,
        shots: [
          { key: "station.arrival", speaker: "Rowan", text: "Look!", zoom: 2 },
          { title: "Pan" },
        ],
      }),
    );
    await btn("Import 1 new line").click();
    await btn("Edit line").click();
    await field("Spoken line").fill("Over here!");
    await btn("Cutscenes").click();
    await expect(btn("Change storyboard")).toBeVisible();
    await expect(page.getByText("station.json", { exact: true })).toBeVisible();
    await shot("refresh");
    await page.getByText("Previous dialogue").click();
    await expect(
      page
        .locator(".cut-preview details small")
        .filter({ hasText: "Rowan · Look!" }),
    ).toBeVisible();
    const staged = await download();
    expect(staged.shots[0]).toMatchObject({
      key: "station.arrival",
      text: "Over here!",
      zoom: 2,
    });
    expect(staged.shots[1]).toEqual({ title: "Pan" });
    await field("Use embedded dialogue only").check();
    expect((await download()).shots[0].key).toBe("");
    await btn("Conversation").click();
    await btn("Deliver").click();
    await btn("Localization").click();
    await field("Find source").fill("station.arrival");
    await page
      .getByRole("combobox", { name: "Show translations" })
      .selectOption("Missing");
    const translation = page.getByRole("textbox", { name: /^Translation / });
    await expect(translation).toHaveCount(1);
    await translation.pressSequentially("Bonjour");
    await expect(translation).toHaveValue("Bonjour");
    await translation.blur();
    await expect(translation).toHaveCount(0);
    await page
      .getByRole("combobox", { name: "Show translations" })
      .selectOption("All");
    await btn("Approve translation").click();
    await expect(
      page
        .locator(".translations section")
        .getByText("Approved", { exact: true }),
    ).toBeVisible();
    await btn("Production").click();
    await page
      .getByRole("combobox", { name: "Recording language", exact: true })
      .selectOption("fr");
    await field("Find recordings").fill("station.arrival");
    const wav = Buffer.alloc(1644);
    wav.write("RIFF");
    wav.writeUInt32LE(1636, 4);
    wav.write("WAVEfmt ", 8);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(8000, 24);
    wav.writeUInt32LE(16000, 28);
    wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34);
    wav.write("data", 36);
    wav.writeUInt32LE(1600, 40);
    await field("Attach take").setInputFiles({
      name: "voice.wav",
      mimeType: "audio/wav",
      buffer: wav,
    });
    await expect(
      page.getByRole("combobox", { name: "Take status", exact: true }),
    ).toHaveValue("Recorded");
    await field("Seconds").fill("2.5");
    await shot("takes");
    const csv = page.waitForEvent("download");
    await btn("Recording sheet").click();
    expect(readFileSync(await (await csv).path(), "utf8")).toContain(
      '"2.5","Approved","Recorded","Yes"',
    );
    await btn("Localization").click();
    await translation.fill("Salut");
    await expect(btn("Approve translation")).toBeEnabled();
    await btn("Production").click();
    await page
      .getByRole("combobox", { name: "Recording language", exact: true })
      .selectOption("fr");
    await page
      .getByRole("combobox", { name: "Show takes", exact: true })
      .selectOption("Script changed");
    await expect(page.getByText(/Script changed or unverified/)).toBeVisible();
    await btn("Localization").click();
    await translation.fill("Bonjour");
    await btn("Edit source").click();
    await btn("Flowchart").click();
    await btn("Play from here").click();
    await expect(
      page.getByRole("heading", { name: "Over here!" }),
    ).toBeVisible();
    await btn("Show flowchart").click();
    await btn("Edit start line").click();
    await btn("Cutscenes").click();
    await btn("Update storyboard").click();
    expect(
      (await download()).shots.find((s) => s.speaker === "Rowan")?.translations
        ?.fr?.text,
    ).toBe("Bonjour");
    await btn("Conversation").click();
    await page.setViewportSize({ width: 390, height: 844 });
    await shot("cuts-mobile");
    await field("Game section").selectOption("Dialogue");
    await btn("Close line details").click();
    await shot("dialogue-mobile");
    await btn("Browse 3 lines").click();
    await btn("Elara I thought the last train had left.").click();
    await btn("Line details").click();
    await expect(field("Spoken line")).toHaveValue(
      "I thought the last train had left.",
    );
    await btn("Close line details").click();
    await btn("Conversation").click();
    await expect(field("Turn 2")).toHaveValue("Then why are you still here?");
    await field("Turn 2").press("Control+Enter");
    await expect(field("Speaker 3")).toHaveValue("Elara");
    await field("Turn 3").fill("I came back.");
    await shot("thread-phone");
    await page.setViewportSize({ width: 1536, height: 900 });
    await shot("thread");
    await btn("Inspect turn 3").click();
    await expect(field("Spoken line")).toHaveValue("I came back.");
    await expect(btn("Saved")).toBeVisible();
    await page.reload();
    await btn("Game").click();
    await btn("Conversation").click();
    await expect(field("Turn 3")).toHaveValue("I came back.");
    await btn("Cutscenes").click();
    await btn("Manuscript").last().click();
    await btn("Draft screenplay").click();
    await field("Screenplay draft").fill("WAIT: -2");
    await expect(btn("Create conversation")).toBeDisabled();
    await field("Screenplay draft").fill(
      "SCENE: Station\nNell [happy]: Hello!\nCAMERA: Wide\nRowan: Hi.",
    );
    await btn("Draft dialogue with AI").click();
    await btn("Generate").click();
    await expect(field("Suggestion 1")).toBeVisible();
    await btn("Reject").click();
    await expect(field("Screenplay draft")).toHaveValue(/^SCENE/);
    await btn("Draft dialogue with AI").click();
    await btn("Generate").click();
    await expect(field("Suggestion 1")).toBeVisible();
    await btn("Accept").click();
    await expect(field("Screenplay draft")).toHaveValue(/^Nell/);
    await shot("script");
    await btn("Create conversation").click();
    const converted = await download();
    expect(converted.shots[0].orchardDirection).toMatchObject({
      emotion: "happy",
    });
    expect(converted.shots[1].orchardDirection).toMatchObject({
      cues: [{ kind: "Camera", value: "Wide" }],
    });
    await btn("Deliver").click();
    await page.locator(".tabs").getByText("Export", { exact: true }).click();
    await btn("Playtest").click();
    await btn("Routes").click();
    await btn("New test").click();
    await field("Test name").fill("Reach a reply");
    await btn("Run checks").click();
    await expect(page.getByText(/Check failures/)).toBeVisible();
    const append = page.getByRole("combobox", { name: "Append choice" });
    await append.selectOption({ index: 1 });
    await append.selectOption({ index: 1 });
    await btn("Run checks").click();
    await expect(page.getByText(/1 \/ 1 tests/)).toBeVisible();
    await shot("checks");
    await page.setViewportSize({ width: 390, height: 844 });
    await shot("checks-phone");
    expect(
      await page
        .locator(".narrative-tests h2")
        .evaluate((el) => el.clientHeight),
    ).toBeLessThan(42);
    await page.setViewportSize({ width: 1536, height: 900 });
    const result = page.waitForEvent("download");
    await btn("Download report").click();
    expect(
      JSON.parse(readFileSync(await (await result).path(), "utf8"))
        .scenarios[0],
    ).toMatchObject({ passed: true, step: 2 });
    await btn("Write").click();
    await btn("Dialogue").click();
    await btn("Inspect turn 1").click();
    await page.getByText("Triggers and cutscene timeline").click();
    for (const action of ["Discard staging", "Append cues"]) {
      await btn("Suggest staging with AI").click();
      await btn("Generate").click();
      await expect(field("Suggestion 1")).toBeVisible();
      await btn("Accept").click();
      await expect(page.getByText("0s · Camera · Pan left")).toBeVisible();
      await btn(action).click();
      await expect(page.getByPlaceholder("Cue key or line")).toHaveCount(
        action === "Append cues" ? 1 : 0,
      );
    }
    await expect(btn("Saved")).toBeVisible();
    await page.reload();
    await btn("Game").click();
    await btn("Playtest").click();
    await btn("Routes").click();
    await expect(field("Test name")).toHaveValue("Reach a reply");
    await btn("Deliver").click();
    await page.locator(".tabs").getByText("Export", { exact: true }).click();
    await btn("Production").click();
    await page
      .getByRole("combobox", { name: "Recording language" })
      .selectOption("fr");
    await field("Find recordings").fill("station.arrival");
    await expect(field("Seconds")).toHaveValue("2.5");
    await expect(page.locator("audio")).toHaveCount(1);
    await page.setViewportSize({ width: 390, height: 844 });
    await shot("production-phone");
    await page.setViewportSize({ width: 1536, height: 900 });
    await page.locator(".tabs").getByText("Export", { exact: true }).click();
    const zip = page.waitForEvent("download");
    await btn("Download add-on (.zip)").click();
    const bytes = readFileSync(await (await zip).path());
    const contents = unzipSync(bytes);
    for (const name of [
      "storyboard.gd",
      "script_orchard.gd",
      "plugin.cfg",
      "SCRIPT_ORCHARD-LICENSE.txt",
    ])
      expect(contents["addons/script_orchard/" + name].length).toBeGreaterThan(
        0,
      );
    if (process.env.QA_SHOTS)
      writeFileSync(join(process.env.QA_SHOTS, "addon.zip"), bytes);
    await expect(page.locator("vite-error-overlay")).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    server.kill();
    await once(server, "exit");
    rmSync(dir, { recursive: true, force: true });
  }
});
