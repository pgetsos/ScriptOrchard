import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { cleanHtml } from "../shared/clean.ts";
import type { Project } from "../shared/model.ts";
import { hostile, scrambled } from "./hostileHtml.ts";
import { chooseWritingAndGames } from "./onboarding";
import { freePort } from "./ports";

// Everything the toolbar, shortcuts and pasting can make.
const formats = `
<h1>One</h1><h2 style="text-align: center">Two</h2><h3>Three</h3><h4>Four</h4><h5>Five</h5><h6>Six</h6>
<p>Plain <strong>bold</strong> <em>italic</em> <u>underlined</u> <s>struck</s> <code>code</code> <mark>marked</mark> H<sub>2</sub>O x<sup>2</sup></p>
<p><strong><em><u><mark>All of them</mark></u></em></strong></p>
<p style="text-align: left">Left</p><p style="text-align: center">Centre</p><p style="text-align: right">Right</p><p style="text-align: justify">Justified</p>
<p>Line<br>break, &lt;tag&gt; &amp;amp; “quotes”&nbsp;—&nbsp;ελληνικά 日本語 👩‍👩‍👧</p><p></p>
<p><a href="https://example.com/a?b=1&amp;c=%22d%22#e">link</a> <a href="http://example.com/a b" title="A &quot;title&quot; &lt;b&gt;" target="_self" rel="author">other</a></p>
<p>Met <span data-codex="ENTRY" class="reference" data-entry="ENTRY">Mara</span>.</p>
<blockquote><p>Quote</p><blockquote><p>Inner</p></blockquote></blockquote>
<ul><li><p>One</p><ul><li><p>Two</p></li></ul></li></ul>
<ol start="3" type="a"><li><p>Three</p></li></ol><ol><li><p>One</p></li></ol>
<pre><code class="language-ts">if (a &lt; b &amp;&amp; c) {\n  go();\n}</code></pre><pre><code>plain</code></pre>
<hr>
<table><tbody><tr><th colspan="2" colwidth="120,80"><p>Head</p></th></tr><tr><td rowspan="2" style="text-align: right"><p>Cell</p></td><td><p style="text-align: center">Centre</p></td></tr><tr><td><p></p></td></tr></tbody></table>
<p>End</p>`;

test("text from the editor is stored exactly as it was written", async ({
  page,
}) => {
  const port = await freePort(),
    url = `http://127.0.0.1:${port}/`,
    dir = mkdtempSync(join(tmpdir(), "orchard-clean-")),
    password = crypto.randomUUID();
  const server = spawn(process.execPath, ["server/main.ts"], {
    env: {
      ...process.env,
      PORT: String(port),
      HOST: "127.0.0.1",
      DATA_DIR: dir,
      BACKUP_SCHEDULE: "off",
      WRITER_PASSWORD: password,
      SEED_PATH: "",
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  try {
    await once(server.stdout, "data");
    await page.goto(url);
    await page.getByLabel("Workspace password").fill(password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await chooseWritingAndGames(page);
    const text = page.getByRole("textbox", { name: "Scene text" }).first();
    await text.click();
    const written = (html: string) => write(page, html);
    /** Puts HTML in the editor and returns what the editor made of it. */
    async function write(page: Page, html: string) {
      const saved = page.waitForResponse(
        (r) =>
          r.url().includes("/api/project") && r.request().method() === "PUT",
      );
      const made = await text.evaluate((el, html) => {
        const editor = (el as any).editor;
        editor.commands.setContent(html, { emitUpdate: true });
        return editor.getHTML() as string;
      }, html);
      const answer = await (await saved).json();
      const { project } = (await (
        await page.request.get(url + "api/project")
      ).json()) as { project: Project };
      return {
        made,
        answer,
        stored: project.acts[0].chapters[0].scenes[0].body,
      };
    }
    const all = await written(formats);
    for (const tag of [
      ..."h1 h2 h3 h4 h5 h6 strong em u s code mark sub sup a".split(" "),
      ..."blockquote ul ol li pre hr br table colgroup col th td".split(" "),
    ])
      expect(all.made, tag).toMatch(new RegExp(`<${tag}[ >]`));
    for (const part of [
      'data-codex="ENTRY"',
      'class="language-ts"',
      'start="3"',
      'colspan="2"',
      'colwidth="120,80"',
      "text-align: justify",
    ])
      expect(all.made).toContain(part);
    expect(cleanHtml(all.made)).toBe(all.made);
    expect(all.stored).toBe(all.made);
    // The server has nothing to correct, so the editor keeps its text.
    expect(all.answer.project).toBeUndefined();

    // A link pasted from a page brings its class. The stored text is without
    // it, and the editor goes on from there.
    const pasted = await written(
      '<p>See <a class="button overlay" href="https://example.com/">this</a></p>',
    );
    expect(pasted.stored).toBe(
      cleanHtml(pasted.made).replace(' class="button overlay"', ""),
    );
    expect(pasted.stored).not.toContain("overlay");
    await expect(text).toContainText("See this");
    await expect(text.locator("a")).not.toHaveClass(/overlay/);
    await text.press("End");
    await page.keyboard.type(" and more");
    await expect(page.getByText("Saved", { exact: true })).toBeVisible();
    await expect(text).toContainText("See this and more");
  } finally {
    const exited = once(server, "exit");
    server.kill();
    await exited;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a browser finds nothing in cleaned text that runs or loads", async ({
  page,
}) => {
  const inputs = [...hostile, ...scrambled(20000, 2)];
  const found = await page.evaluate(
    (list) => {
      const tags =
        /^(?:A|B|BR|DEL|EM|H\d|I|LI|OL|P|S|SPAN|SUB|SUP|TABLE|TBODY|TD|TR|U|UL)$/;
      const names = /^(?:align|cite|class|dir|hidden|href|lang|style|title)$/;
      const bad: string[] = [];
      for (const [input, html] of list) {
        const box = new DOMParser().parseFromString(html, "text/html").body;
        for (const el of box.querySelectorAll<HTMLElement>("*")) {
          const fine =
            tags.test(el.tagName) &&
            [...el.attributes].every((a) => names.test(a.name)) &&
            /^(?:$|https?:\/\/)/.test(el.getAttribute("href") ?? "") &&
            !el.style.position;
          if (!fine) bad.push(input + " => " + el.outerHTML);
        }
      }
      return bad.slice(0, 20);
    },
    inputs.map((input) => [input, cleanHtml(input)]),
  );
  expect(found).toEqual([]);
});
