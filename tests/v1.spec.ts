import { freePorts } from "./ports";
import { test, expect } from "@playwright/test";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { totp } from "../server/factors";

const [port] = await freePorts(1);
// The race below depends on intercepting the publish POST. WebKit can
// bypass page.route once a service worker takes control of the page.
test.use({ serviceWorkers: "block" });
test("two live editors merge, publish and restore, MFA, audit and maps", async ({
  page,
  browser,
}) => {
  const dir = mkdtempSync(join(tmpdir(), "script-orchard-one-")),
    url = `http://127.0.0.1:${port}/`,
    password = crypto.randomUUID();
  const proc = spawn(process.execPath, ["server/main.ts"], {
    env: {
      ...process.env,
      PORT: String(port),
      DATA_DIR: dir,
      BACKUP_DIR: join(dir, "copies"),
      WRITER_PASSWORD: password,
      SEED_PATH: "",
      HOST: "127.0.0.1",
      SECURE_COOKIE: "false",
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const other = await browser.newPage();
  const errors: string[] = [];
  for (const p of [page, other])
    p.on("pageerror", (e) => errors.push(e.message));
  const headers = { "X-Writer": "1" };
  const post = (path: string, data: object) =>
    page.request.post(url + "api/" + path, { headers, data });
  const project = async () =>
    await (await page.request.get(url + "api/project")).json();
  try {
    await once(proc.stdout, "data");
    expect((await post("login", { password })).ok()).toBeTruthy();
    expect(
      (
        await post("accounts", { name: "editor", password, role: "editor" })
      ).ok(),
    ).toBeTruthy();
    expect(
      (
        await other.request.post(url + "api/login", {
          headers,
          data: { password, name: "editor" },
        })
      ).ok(),
    ).toBeTruthy();
    await page.addInitScript(() => {
      // Hold back this editor's own echo while still delivering peer changes.
      window.EventSource = class extends EventSource {
        constructor(url: string | URL, options?: EventSourceInit) {
          super(url, options);
          this.addEventListener("room", (event) => {
            if (
              document.body?.dataset.holdEcho &&
              JSON.parse((event as MessageEvent).data).actor === "owner"
            )
              event.stopImmediatePropagation();
          });
        }
      };
    });
    await page.goto(url);
    await page.getByRole("button", { name: "Writing and games" }).click();
    await page.getByLabel("Scene text", { exact: true }).fill("Seed");
    await page.getByTitle("Co-write this scene").click();
    const a = page.getByLabel("Shared scene"),
      b = other.getByLabel("Shared scene");
    await expect(a).toBeEditable();
    await other.goto(url);
    await other.getByRole("button", { name: "Writing only" }).click();
    await expect(
      other.getByRole("button", { name: "Manuscript", exact: true }),
    ).toBeVisible();
    await expect(
      other.getByRole("button", { name: "Game", exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Game", exact: true }),
    ).toBeVisible();
    await other.getByTitle("Co-write this scene").click();
    await expect(b).toBeEditable();
    await expect(b).toContainText("Seed");
    await Promise.all([a.press("End"), b.press("Home")]);
    await Promise.all([
      a.pressSequentially(" East"),
      b.pressSequentially("West "),
    ]);
    for (const el of [a, b]) await expect(el).toContainText("West Seed East");
    // Delay one writer's acknowledgement until the following peer update has
    // already reached both editors. Publishing must still close the shared draft.
    const publish = page.getByText("Publish draft");
    await expect(publish).toBeEnabled();
    await expect(other.getByText("Publish draft")).toBeEnabled();
    let release!: () => void;
    const delayed = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(
      "**/api/room/*",
      async (route) => {
        const response = await route.fetch();
        await delayed;
        await route.fulfill({ response });
      },
      { times: 1 },
    );
    try {
      await a.press("End");
      await page.keyboard.insertText(".");
      await expect(b).toContainText("West Seed East.");
      await b.press("Home");
      await other.keyboard.insertText("Go ");
      await expect(a).toContainText("Go West Seed East.");
    } finally {
      release();
    }
    // A real conflicting finish must leave both the saved project and room intact.
    const before = await project();
    const roomUrl =
      url + "api/room/" + before.project.acts[0].chapters[0].scenes[0].id;
    const room = async () => (await page.request.get(roomUrl)).json();
    await expect(publish).toBeEnabled();
    await page.route(
      roomUrl,
      async (route) => {
        expect(route.request().postDataJSON().finish).toBe(
          (await room()).version,
        );
        await b.press("End");
        await other.keyboard.insertText("!");
        await expect(a).toContainText("East.!");
        await route.continue();
      },
      { times: 1 },
    );
    await publish.click();
    await expect(page.getByText(/New edits arrived/)).toBeVisible();
    expect(await project()).toEqual(before);
    expect(await room()).toBeTruthy();
    // Invert the order. The peer event is earlier than the pending edit.
    // The local HTTP acknowledgement now has to win before its echo arrives.
    await page.evaluate(() => {
      document.body.dataset.holdEcho = "yes";
    });
    await page.route(
      roomUrl,
      async (route) => {
        await b.press("Home");
        await other.keyboard.insertText("Now ");
        await expect(a).toContainText("Now Go West Seed East.!!");
        await route.continue();
      },
      { times: 1 },
    );
    await a.press("End");
    await page.keyboard.insertText("!");
    await expect(b).toContainText("Now Go West Seed East.!!");
    await publish.click();
    await expect(other.getByText(/Draft closed/)).toBeVisible();
    expect(await room()).toBeNull();
    const saved = await project();
    expect(saved.rev).toBe(before.rev + 1);
    expect(saved.project.acts[0].chapters[0].scenes[0].drafts).toHaveLength(1);
    await expect(page.getByLabel("Scene text", { exact: true })).toContainText(
      "Now Go West Seed East.!!",
    );
    await other.close();
    const copy = await post("copies", { password });
    expect(copy.ok()).toBeTruthy();
    const name = (await copy.json()).find((n: string) => n.includes("manual"));
    const snap = await project();
    snap.project.title = "Changed";
    expect(
      (
        await page.request.put(url + "api/project", { headers, data: snap })
      ).ok(),
    ).toBeTruthy();
    expect(
      (
        await post("copies", { name, password, rev: (await project()).rev })
      ).ok(),
    ).toBeTruthy();
    expect((await project()).project.title).toBe("Untitled project");
    await page.reload();
    await page.getByRole("button", { name: "World", exact: true }).click();
    await page.getByRole("button", { name: "Maps", exact: true }).click();
    await page.getByLabel(/Import map image/).setInputFiles({
      name: "town.png",
      mimeType: "image/png",
      buffer: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        "base64",
      ),
    });
    await expect(page.getByLabel("Map title")).toHaveValue("town");
    await page.getByRole("button", { name: "Board", exact: true }).click();
    await page.getByRole("button", { name: "Threads", exact: true }).click();
    await page.getByText("Add setup").click();
    await expect(page.getByText("Unresolved", { exact: true })).toBeVisible();
    await page.keyboard.press("Control+s");
    expect((await page.request.get(url + "api/audit")).ok()).toBeTruthy();
    const key = (
      await (await post("factor", { action: "setup", password })).json()
    ).key;
    const bits = [...key]
      .map((c) =>
        "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
          .indexOf(c)
          .toString(2)
          .padStart(5, "0"),
      )
      .join("");
    const secret = Buffer.from(bits.match(/.{8}/g)!.map((x) => parseInt(x, 2)));
    const code = totp(secret, Math.floor(Date.now() / 30000));
    const result = await (
      await post("factor", { action: "confirm", code, password })
    ).json();
    expect(result.enabled).toBe(true);
    expect((await post("login", { password, code })).status()).toBe(403);
    expect(
      (await post("login", { password, code: result.codes[0] })).status(),
    ).toBe(200);
    expect(
      (await post("login", { password, code: result.codes[0] })).status(),
    ).toBe(403);
    expect(errors).toEqual([]);
  } finally {
    if (!other.isClosed()) await other.close();
    proc.kill();
    await once(proc, "exit");
    rmSync(dir, { recursive: true, force: true });
  }
});
