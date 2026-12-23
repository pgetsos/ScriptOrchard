import { test, expect } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { readFileSync } from "node:fs";
import { choice, line } from "../shared/game.ts";
import { button, gameApp, tab } from "./gameApp";
import { freePort } from "./ports";

const app = gameApp(await freePort());

/** A tenth of a second of silence. */
function silence(bits: 16 | 24) {
  const frame = bits / 8,
    size = 800 * frame;
  const wav = Buffer.alloc(44 + size);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(36 + size, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(8000 * frame, 28);
  wav.writeUInt16LE(frame, 32);
  wav.writeUInt16LE(bits, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(size, 40);
  return "data:audio/wav;base64," + wav.toString("base64");
}

test("Unity and Unreal files come with scripts, a story and its recordings", async ({
  page,
}) => {
  await app.open(page, (g, scene) => {
    g.scenarios = [
      { id: "s", title: "Way out", start: "a", path: [], expected: "" },
    ];
    g.lines = [
      {
        ...line(scene),
        id: "a",
        entry: "harbour",
        speaker: "Mira",
        text: "Hello",
        audio: silence(16),
        choices: [{ ...choice(), id: "c", text: "Bye", target: "b" }],
      },
      {
        ...line(scene),
        id: "b",
        speaker: "Ivo",
        text: "Night",
        audio: silence(24),
      },
    ];
  });
  await tab(page, "Deliver", "Export");
  const part = page.getByRole("region", { name: "Unity and Unreal" });
  await expect(part).toContainText("Preview.");
  await expect(part).toContainText("Way out");
  const get = async (name: string) => {
    const download = page.waitForEvent("download");
    await button(page, name).click();
    const file = await download;
    return {
      name: file.suggestedFilename(),
      files: unzipSync(new Uint8Array(readFileSync(await file.path()))),
    };
  };
  const unity = await get("Download Unity files");
  expect(unity.name).toBe("ScriptOrchard-Unity.zip");
  expect(
    Object.keys(unity.files)
      .filter((x) => !x.endsWith("/"))
      .sort(),
  ).toEqual([
    "ScriptOrchard/Editor/StoryImporter.cs",
    "ScriptOrchard/LICENSE.txt",
    "ScriptOrchard/README.txt",
    "ScriptOrchard/Story.cs",
    "ScriptOrchard/Story/story.json",
    "ScriptOrchard/Story/vo/a.default.wav",
    "ScriptOrchard/Story/vo/b.default.wav",
    "ScriptOrchard/StoryExample.cs",
    "ScriptOrchard/StoryRunner.cs",
  ]);
  const story = JSON.parse(
    strFromU8(unity.files["ScriptOrchard/Story/story.json"]),
  );
  expect(story.lines[0].voices[0].file).toBe("vo/a.default.wav");

  await part.getByLabel("Game engine").selectOption("unreal");
  await button(page, "Download Unreal files").click();
  await expect(part.getByRole("status")).toContainText("Ivo · “Night”");
  const unreal = await get("Download anyway");
  expect(unreal.name).toBe("ScriptOrchard-Unreal.zip");
  expect(Object.keys(unreal.files)).toContain(
    "ScriptOrchard/Source/ScriptOrchardTables.h",
  );
  expect(Object.keys(unreal.files)).toContain(
    "ScriptOrchard/Tables/DT_ScriptOrchardLines.json",
  );
  expect(Object.keys(unreal.files).filter((x) => x.endsWith(".wav"))).toEqual([
    "ScriptOrchard/Voice/VO_a_default.wav",
    "ScriptOrchard/Voice/VO_b_default.wav",
  ]);
  await expect(button(page, "Download Unreal files")).toBeVisible();
});
