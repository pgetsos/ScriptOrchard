import { freePorts } from "./ports";
import { chooseWritingAndGames } from "./onboarding";
import { isolationHint } from "./webkit";
import { test, expect } from "@playwright/test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";

const [port, chatPort] = await freePorts(2);

test("private workspace with autosave, backup, restore, library and optional local AI", async ({
  page,
  browserName,
}) => {
  const dir = mkdtempSync(join(tmpdir(), "nw-test-"));
  const password = randomUUID();
  const server = spawn(process.execPath, ["server/main.ts"], {
    env: {
      ...process.env,
      PORT: String(port),
      SEED_PATH: "",
      HOST: "127.0.0.1",
      WRITER_PASSWORD: password,
      DATA_DIR: dir,
      SECURE_COOKIE: "false",
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  try {
    await once(server.stdout, "data");
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("console", (m) => {
      if (
        ["warning", "error"].includes(m.type()) &&
        !isolationHint(browserName, m.text())
      )
        errors.push(m.text() + " " + JSON.stringify(m.location()));
    });
    await page.addInitScript(() =>
      document.addEventListener("securitypolicyviolation", (e) =>
        console.error(
          e.violatedDirective,
          e.sourceFile,
          e.lineNumber,
          e.columnNumber,
        ),
      ),
    );
    const btn = (name: string) =>
      page.getByRole("button", { name, exact: true });
    const title = (name: string) => page.getByTitle(name, { exact: true });
    const shot = async (name: string) => {
      await page.evaluate(() => document.fonts.ready);
      if (process.env.QA_SHOTS)
        await page.screenshot({
          path: join(process.env.QA_SHOTS, name + ".png"),
        });
    };
    const url = `http://127.0.0.1:${port}/`;
    await page.goto(url);
    expect((await page.request.get(url + "api/backup")).status()).toBe(401);
    expect((await page.request.get(url + "private/project.zip")).status()).toBe(
      404,
    );
    expect(
      (
        await page.request.post(url + "api/login", { data: { password } })
      ).status(),
    ).toBe(403);
    await expect(page).toHaveURL(url);
    await expect(page).toHaveTitle("Script Orchard");
    await page.getByLabel("Workspace password").fill(password);
    await btn("Sign in").click();
    await chooseWritingAndGames(page);
    const editor = page.getByRole("textbox", { name: "Scene text" });
    await expect(editor).toBeVisible();
    await expect(page.locator("vite-error-overlay")).toHaveCount(0);
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect
      .poll(() =>
        page
          .locator(".paper .toolbar")
          .evaluate((el) => el.scrollWidth - el.clientWidth),
      )
      .toBeLessThanOrEqual(1);
    await shot("desktop");
    await btn("Game").click();
    await btn("Deliver").click();
    await page.locator(".tabs").getByText("Export", { exact: true }).click();
    await expect(btn("Sync to Godot")).toHaveCount(0);
    await expect(btn("Game JSON")).toBeDisabled();
    await expect(btn("Download add-on (.zip)")).toBeEnabled();
    await btn("Manuscript").click();
    await expect(editor).toHaveText("");
    await btn("Codex").click();
    await btn("New entry").click();
    await page.getByLabel("Name", { exact: true }).fill("Mira");
    await page.getByLabel("Description").fill("Mira is a baker.");
    await btn("Create entry").click();
    await page.getByPlaceholder("Search names, aliases, tags…").fill("Mira");
    await expect(page.locator(".entry-card").first()).toContainText("Mira");
    await btn("Snippets").click();
    await btn("New snippet").click();
    await page.getByLabel("Title", { exact: true }).fill("Alternate");
    await page.getByLabel("Text", { exact: true }).fill("A different line");
    await btn("Create snippet").click();
    await expect(page.getByText("A different line")).toBeVisible();
    await btn("Manuscript").click();
    await title("Add to outline").click();
    await page.getByText("Scene after the current scene").click();
    await page.getByLabel("Title", { exact: true }).fill("Scene test");
    await btn("Done").click();
    await editor.fill("Mira stepped into the bakery.");
    await editor.press("Control+a");
    await title("Bold").click();
    await expect(editor.locator("strong")).toHaveText(
      "Mira stepped into the bakery.",
    );
    await expect(btn("Saved")).toBeVisible();
    await page.reload();
    await expect(editor.locator("strong")).toContainText("Mira");
    await btn("Settings").click();
    await btn("Appearance").click();
    await page.getByLabel("Highlight Codex references in scenes").check();
    await btn("Manuscript").click();
    await editor.getByText("Mira", { exact: true }).click();
    await expect(page.getByLabel("Description")).toHaveValue(
      "Mira is a baker.",
    );
    await btn("Done").click();
    await btn("Export").click();
    const markdown = page.waitForEvent("download");
    await btn("Manuscript (.md)").click();
    expect(readFileSync(await (await markdown).path(), "utf8")).toContain(
      "**Mira stepped into the bakery.**",
    );
    const downloaded = page.waitForEvent("download");
    await btn("Project data (.json)").click();
    const file = await (await downloaded).path();
    const backup = JSON.parse(readFileSync(file, "utf8"));
    expect(backup.entries.some((e: any) => e.title === "Mira")).toBe(true);
    await page.locator("input[type=file]").setInputFiles(file);
    await page.getByRole("radio", { name: /^In place of/ }).check();
    await btn("Import project").click();
    await expect(btn("Saved")).toBeVisible();
    if (!(await btn("Scene test").isVisible()))
      await page
        .getByRole("button", { name: /^Chapter 1/ })
        .first()
        .click();
    await btn("Scene test").click();
    await expect(editor).toContainText("Mira");
    await btn("Assistant").click();
    await page
      .getByLabel("Message", { exact: true })
      .fill("Manual feedback request");
    await btn("Use Codex or Claude manually").click();
    const preview = page.getByLabel("Prepared prompt");
    await expect(preview).toHaveValue(/Mira is a baker/);
    await expect(preview).toHaveValue(/Manual feedback request/);
    await page.getByLabel("Reply from").selectOption("Claude");
    await page.getByLabel("Paste reply").fill("A manual test reply");
    await btn("Save reply to chat").click();
    await expect(page.locator(".message").last()).toContainText(
      "A manual test reply",
    );
    await expect(page.locator(".message").last()).toContainText("Claude");
    await title("New conversation").click();
    await title("Close assistant").click();
    if (process.env.TEST_MODEL) {
      await btn("Assistant").click();
      await page
        .getByLabel("Assistant model")
        .selectOption(process.env.TEST_MODEL);
      await page
        .getByLabel("Message", { exact: true })
        .fill("Give Mira a five-word greeting. Reply with the greeting only.");
      await title("Send").click();
      await expect(page.locator(".message p").last()).toHaveText(/.+/, {
        timeout: 90000,
      });
      await expect(page.getByRole("status")).toContainText("Mira");
      await shot("assistant");
      await title("Save as snippet").click();
      await expect(page.getByRole("status")).toContainText("Saved to Snippets");
      await title("Close assistant").click();
      await expect(btn("Saved")).toBeVisible();
      await page.reload();
      await btn("Chats").click();
      await page.getByText(/Give Mira a five-word/).click();
      await expect(page.locator(".message")).toHaveCount(2);
      await title("Close assistant").click();
      await btn("Manuscript").click();
    }
    await title("Revision history").click();
    await page.getByText(/^#1 ·/).click();
    await btn("Restore project").click();
    await expect(btn("Saved")).toBeVisible();
    const original = await (await page.request.get(url + "api/backup")).json();
    expect(original.entries.some((e: any) => e.title === "Mira")).toBe(false);
    {
      await btn("Export").click();
      await page.locator("input[type=file]").setInputFiles({
        name: "example.json",
        mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify(original)),
      });
      await expect(btn("Import project")).toBeVisible();
      await btn("Back").click();
      await title("Close").click();
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await expect(editor).toBeVisible();

    await shot("mobile");
    expect(
      await page
        .locator(".toolbar")
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
    await title("Toggle sidebar").click();
    await btn("Codex").click();
    await expect(btn("New entry")).toBeVisible();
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

test("Assistant shows pending questions and formatted replies across layouts", async ({
  page,
}) => {
  const dir = mkdtempSync(join(tmpdir(), "orchard-chat-")),
    password = randomUUID();
  const server = spawn(process.execPath, ["server/main.ts"], {
    env: {
      ...process.env,
      PORT: String(chatPort),
      SEED_PATH: "",
      HOST: "127.0.0.1",
      DATA_DIR: dir,
      WRITER_PASSWORD: password,
      SECURE_COOKIE: "false",
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(err.message));
  const b = (name: string) => page.getByRole("button", { name, exact: true });
  const title = (name: string) => page.getByTitle(name, { exact: true });
  const shot = async (name: string) => {
    if (process.env.QA_SHOTS)
      await page.screenshot({
        path: join(process.env.QA_SHOTS, name + ".png"),
      });
  };
  const model = "ChatGPT · Codex";
  const answer = [
    "## A quieter ending",
    "Try **one change** before the scene ends.",
    "- Let *Mira* hesitate.",
    "- Leave the key on the table.",
    "",
    "> Let him wonder.",
    "",
    "| Character | Knows |",
    "| --- | --- |",
    "| Mira | The truth |",
    "",
    "```text",
    "MIRA: What key?",
    "```",
    "",
    "[Read more](https://example.org)",
    "![tracker](https://example.org/bad.png)",
    "<img src=x onerror=alert(1)>",
  ].join("\n");
  try {
    await once(server.stdout, "data");
    // Intercept before the service worker so every browser uses the same
    // synthetic provider. Keep a request open until Stop aborts it.
    await page.addInitScript(
      ({ model, answer }) => {
        const real = window.fetch.bind(window);
        window.fetch = async (input, init) => {
          if (input === "/api/models") return Response.json([model]);
          if (input !== "/api/chat") return real(input, init);
          const prompt = JSON.parse(String(init?.body)).prompt;
          if (prompt === "Try again")
            return Response.json(
              { error: "Provider offline" },
              { status: 502 },
            );
          if (prompt === "Wait for a response")
            return new Promise((_resolve, reject) => {
              init?.signal?.addEventListener(
                "abort",
                () => reject(new DOMException("Stopped", "AbortError")),
                { once: true },
              );
            });
          if (prompt !== "Stream this")
            return new Response(
              JSON.stringify({ result: { content: answer, sources: [] } }) +
                "\n",
            );
          const first = "**Partial**",
            encode = (part: object) =>
              new TextEncoder().encode(JSON.stringify(part) + "\n");
          return new Response(
            new ReadableStream({
              start(controller) {
                controller.enqueue(encode({ delta: first }));
                window.addEventListener(
                  "finish-chat",
                  () => {
                    controller.enqueue(
                      encode({
                        result: { content: first + " and done", sources: [] },
                      }),
                    );
                    controller.close();
                  },
                  { once: true },
                );
              },
            }),
          );
        };
      },
      { model, answer },
    );
    await page.goto(`http://127.0.0.1:${chatPort}/`);
    await page.getByLabel("Workspace password").fill(password);
    await b("Sign in").click();
    await chooseWritingAndGames(page);
    await b("Assistant").click();
    const box = page.getByRole("textbox", { name: "Message", exact: true });
    await expect(page.getByLabel("Assistant model")).toHaveValue(model);
    await box.fill("Wait for a response");
    await box.press("Enter");
    await expect(page.locator(".thread-question")).toContainText(
      "Wait for a response",
    );
    await expect(page.locator(".chat-activity")).toContainText(
      "Waiting for ChatGPT",
    );
    await expect(page.locator(".chat-activity time")).not.toHaveText("0:00");
    await expect(page.locator(".starters")).toHaveCount(0);
    await shot("chat-wait");
    await b("Expand chat").click();
    await expect(
      page.getByRole("dialog", { name: "Full window chat" }),
    ).toBeVisible();
    await expect(page.locator(".thread-question")).toBeVisible();
    await b("Stop").click();
    await expect(box).toHaveValue("Wait for a response");
    await expect(page.locator(".chat-notice")).toContainText("Stopped");
    await box.fill("Try again");
    await title("Send").click();
    await expect(page.locator(".chat-notice")).toContainText(
      "Provider offline",
    );
    await expect(box).toHaveValue("Try again");
    await box.fill("How can I end this chapter?");
    await title("Send").click();
    const reply = page.locator(".reply-body").last();
    await expect(reply.locator("h2")).toHaveText("A quieter ending");
    await expect(reply.locator("strong")).toHaveText("one change");
    await expect(reply.locator("li")).toHaveCount(2);
    await expect(reply.locator("table td")).toHaveCount(2);
    await expect(reply.locator("pre code")).toContainText("MIRA:");
    await expect(reply.locator("img,script")).toHaveCount(0);
    await expect(reply.locator("a")).toHaveAttribute(
      "rel",
      "noopener noreferrer",
    );
    await expect(page.locator(".thread-question")).toHaveCount(1);
    await box.fill("Could she say less?");
    await shot("chat-wide");
    await page.keyboard.press("Escape");
    await expect(b("Expand chat")).toBeVisible();
    await expect(box).toHaveValue("Could she say less?");
    await expect(reply.locator("h2")).toBeVisible();
    const editor = page.getByRole("textbox", {
      name: "Scene text",
      exact: true,
    });
    // The manuscript owns the selection even when the Assistant has focus.
    await editor.fill("Before.After.");
    const selectText = async (start: number, end = start) => {
      await editor.focus();
      await editor.evaluate(
        async (el, [start, end]) => {
          const text = el.querySelector("p")!.firstChild!;
          window.getSelection()!.setBaseAndExtent(text, start, text, end);
          await new Promise((resolve) => requestAnimationFrame(resolve));
        },
        [start, end],
      );
    };
    await selectText(7);
    await box.focus();
    await b("Insert at cursor").click();
    await expect(editor.locator("h2")).toHaveText("A quieter ending");
    await expect(editor.locator(":scope > p").first()).toHaveText("Before.");
    await expect(editor.locator(":scope > p").last()).toHaveText("After.");
    await expect(editor.locator("table td")).toHaveCount(2);
    await expect(editor.locator("li")).toHaveCount(2);
    await expect(editor).toBeFocused();
    await page.keyboard.press("Control+z");
    await expect(editor).toHaveText("Before.After.");
    await selectText(0, 7);
    await expect(b("Replace selection")).toBeVisible();
    await box.focus();
    await b("Expand chat").click();
    await b("Replace selection").click();
    await expect(editor).toBeFocused();
    await expect(editor).not.toContainText("Before.");
    await expect(editor.locator(":scope > p").last()).toHaveText("After.");
    await expect(editor.locator("strong")).toHaveText("one change");
    await page.keyboard.press("Control+z");
    await expect(editor).toHaveText("Before.After.");
    await b("Assistant").click();
    await b("Return to sidebar").click();
    await expect(box).toHaveValue("Could she say less?");
    // Firefox ignores clipboardData passed to a synthetic ClipboardEvent.
    await page.evaluate(() => {
      window.ClipboardEvent = class extends ClipboardEvent {
        constructor(name: string, init?: ClipboardEventInit) {
          super(name, init);
          if (init?.clipboardData)
            Object.defineProperty(this, "clipboardData", {
              value: init.clipboardData,
            });
        }
      };
    });
    // Exercise both clipboard paths without changing the computer's clipboard.
    // Selecting just a few characters should retain their enclosing mark.
    const html = await reply.locator("strong").evaluate((el) => {
      const range = document.createRange();
      range.setStart(el.firstChild!, 4);
      range.setEnd(el.firstChild!, 10);
      window.getSelection()!.removeAllRanges();
      window.getSelection()!.addRange(range);
      const data = new DataTransfer();
      el.dispatchEvent(
        new ClipboardEvent("copy", {
          bubbles: true,
          cancelable: true,
          clipboardData: data,
        }),
      );
      return data.getData("text/html");
    });
    expect(html).toContain("<strong>change</strong>");
    await editor.focus();
    await page.keyboard.press("Control+a");
    await page.keyboard.insertText("One word.");
    await expect(editor).toHaveText("One word.");
    const line = editor.locator("p").filter({ hasText: "One word." });
    await line.evaluate(async (p) => {
      const range = document.createRange();
      range.setStart(p.firstChild!, 4);
      range.setEnd(p.firstChild!, 8);
      window.getSelection()!.removeAllRanges();
      window.getSelection()!.addRange(range);
      await new Promise((resolve) => requestAnimationFrame(resolve));
    });
    expect(await page.evaluate(() => window.getSelection()?.toString())).toBe(
      "word",
    );
    const paragraphs = await editor.locator("p").count();
    await editor.evaluate((el, html) => {
      const data = new DataTransfer();
      data.setData("text/html", html);
      data.setData("text/plain", "change");
      el.dispatchEvent(
        new ClipboardEvent("paste", {
          bubbles: true,
          cancelable: true,
          clipboardData: data,
        }),
      );
    }, html);
    await expect(editor.locator("strong")).toHaveText("change");
    await expect(editor.locator("p")).toHaveCount(paragraphs);
    await expect(editor.locator("p").filter({ hasText: "One" })).toHaveText(
      "One change.",
    );
    for (const modern of [true, false]) {
      await page.evaluate((modern) => {
        const clipboard = new DataTransfer();
        Object.defineProperty(navigator, "clipboard", {
          configurable: true,
          value: modern
            ? {
                async write([item]: ClipboardItem[]) {
                  for (const mime of item.types)
                    clipboard.setData(
                      mime,
                      await (await item.getType(mime)).text(),
                    );
                },
              }
            : undefined,
        });
        const original = document.execCommand.bind(document);
        document.execCommand = (command, ...args) => {
          if (command !== "copy") return original(command, ...args);
          return !document.dispatchEvent(
            new ClipboardEvent("copy", {
              cancelable: true,
              clipboardData: clipboard,
            }),
          );
        };
        document.addEventListener(
          "test-paste",
          (e) =>
            e.target?.dispatchEvent(
              new ClipboardEvent("paste", {
                bubbles: true,
                cancelable: true,
                clipboardData: clipboard,
              }),
            ),
          { once: true },
        );
      }, modern);
      await b("Copy reply").click();
      await expect(page.locator(".chat-notice")).toHaveText(
        "Reply copied with formatting",
      );
      await editor.fill(modern ? "Before.After." : "");
      await editor.focus();
      if (modern) {
        await editor.evaluate(async (el) => {
          window
            .getSelection()!
            .collapse(el.querySelector("p")!.firstChild!, 7);
          await new Promise((resolve) => requestAnimationFrame(resolve));
        });
        expect(
          await editor.evaluate(() => window.getSelection()?.anchorOffset),
        ).toBe(7);
      }
      await editor.dispatchEvent("test-paste", { bubbles: true });
      await expect(editor.locator("h2")).toHaveText("A quieter ending");
      if (modern) {
        await expect(editor.locator(":scope > p").first()).toHaveText(
          "Before.",
        );
        await expect(editor.locator(":scope > p").last()).toHaveText("After.");
      }
      await expect(editor.locator("strong")).toHaveText("one change");
      await expect(editor.locator("em")).toHaveText("Mira");
      await expect(editor.locator("li")).toHaveCount(2);
      await expect(editor.locator("blockquote")).toContainText(
        "Let him wonder.",
      );
      await expect(editor.locator("table td")).toHaveCount(2);
      await expect(editor.locator("pre code")).toContainText("MIRA:");
      await expect(editor.locator("a")).toHaveAttribute("href", /example.org/);
      await expect(editor.locator("img,script")).toHaveCount(0);
    }
    await shot("chat-paste");
    await b("New chat").click();
    await expect(box).toHaveValue("");
    await expect(box).toBeFocused();
    await page
      .getByLabel("Conversation", { exact: true })
      .selectOption({ index: 1 });
    await expect(box).toHaveValue("Could she say less?");
    await page.setViewportSize({ width: 390, height: 844 });
    await b("Expand chat").click();
    await expect(reply.locator("h2")).toBeInViewport();
    await shot("chat-phone");
    await box.fill("Stream this");
    await title("Send").click();
    await expect(reply.locator("strong")).toHaveText("Partial");
    await expect(page.locator(".chat-activity")).toContainText("is replying");
    await b("Return to sidebar").click();
    await expect(reply.locator("strong")).toHaveText("Partial");
    await b("Expand chat").click();
    await page.evaluate(() => window.dispatchEvent(new Event("finish-chat")));
    await expect(reply).toContainText("Partial and done");
    await expect(page.locator(".chat-activity")).toHaveCount(0);
    await expect(b("Return to sidebar")).toBeInViewport();
    await expect(box).toBeInViewport();
    await b("Return to sidebar").click();
    await title("Close assistant").click();
    await expect(b("Saved")).toBeVisible();
    await page.reload();
    await b("Assistant").click();
    await page
      .getByLabel("Conversation", { exact: true })
      .selectOption({ index: 1 });
    await expect(page.locator(".reply-body").first().locator("h2")).toHaveText(
      "A quieter ending",
    );
    expect(errors).toEqual([]);
  } finally {
    server.kill();
    await once(server, "exit");
    rmSync(dir, { recursive: true, force: true });
  }
});
