import { expect, test } from "@playwright/test";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chooseWritingAndGames } from "./onboarding";
import { freePort } from "./ports";

test("history opens every version of a long scene and names a damaged one", async ({
  page,
}) => {
  const port = await freePort(),
    url = `http://127.0.0.1:${port}/`,
    dir = mkdtempSync(join(tmpdir(), "orchard-history-")),
    password = crypto.randomUUID();
  const server = spawn(process.execPath, ["server/main.ts"], {
    env: {
      ...process.env,
      PORT: String(port),
      HOST: "127.0.0.1",
      DATA_DIR: dir,
      WRITER_PASSWORD: password,
      SECURE_COOKIE: "false",
      SEED_PATH: "",
      BACKUP_SCHEDULE: "off",
      OLLAMA_URL: "http://127.0.0.1:1",
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  try {
    await once(server.stdout, "data");
    await page.goto(url);
    await page.getByLabel("Workspace password").fill(password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await chooseWritingAndGames(page);
    const scene = page.getByRole("textbox", { name: "Scene text" }).first();
    await expect(scene).toBeVisible();

    // Long enough to be stored as differences.
    const { rev, project } = await (
      await page.request.get(url + "api/project")
    ).json();
    const body = ["acts", 0, "chapters", 0, "scenes", 0, "body"];
    const versions = new Map<number, string>();
    let last = rev;
    for (const word of ["first", "second", "third", "fourth"]) {
      const text = "The tide came in. ".repeat(3000) + word;
      const saved = await page.request.put(url + "api/project", {
        headers: { "X-Writer": "1" },
        data: {
          rev: last,
          patch: [
            { p: body, v: text },
            { p: ["title"], v: "Version " + word },
          ],
        },
      });
      expect(saved.ok()).toBe(true);
      last = (await saved.json()).rev;
      versions.set(last, "Version " + word);
    }
    expect(project.title).not.toContain("Version");
    const [first, second, third] = versions.keys();

    await page.reload();
    await expect(scene).toBeVisible();
    await page.keyboard.press("Control+k");
    await page
      .getByRole("combobox", { name: /^Search scenes/ })
      .fill("Revision history");
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog").last();
    const row = (id: number) =>
      dialog.getByRole("button", { name: new RegExp("^#" + id + " ") });
    await expect(row(third)).toBeEnabled();
    // Only now, or the server can notice it before anyone opens it.
    using db = new DatabaseSync(join(dir, "writer.sqlite"));
    db.prepare("UPDATE revisions SET body=substr(body,1,100) WHERE id=?").run(
      third,
    );
    await row(third).click();
    await expect(dialog.getByRole("alert")).toContainText(
      "This version is damaged and can't be opened.",
    );
    await expect(row(third)).toBeDisabled();
    await expect(row(third)).toContainText("Damaged, can't be opened");
    await expect(row(second)).toBeEnabled();
    if (process.env.QA_SHOTS)
      await page.screenshot({
        path: join(process.env.QA_SHOTS, "history.png"),
      });
    await row(first).click();
    await expect(dialog).toContainText("Version first");
  } finally {
    const gone = once(server, "exit");
    server.kill();
    await gone;
    rmSync(dir, { recursive: true, force: true });
  }
});
