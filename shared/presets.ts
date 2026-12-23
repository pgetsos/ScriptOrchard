// i18n
export const presets = {
  writing: {
    name: "Novelist",
    description:
      "Writing only · Plan chapters, build your world and revise your manuscript.",
  },
  screen: {
    name: "Screenwriter",
    description:
      "Format scenes, action and dialogue with a screenplay layout and Fountain tools.",
  },
  all: {
    name: "Game writer",
    description:
      "Writing and games · Add branching dialogue, quests, playtesting and Godot export.",
  },
};
export type Preset = keyof typeof presets;
export function isPreset(value: unknown): value is Preset {
  return typeof value === "string" && Object.hasOwn(presets, value);
}
export const presetPrefix = "preset:[";
const writerPart = (name: string) => presetPrefix + JSON.stringify(name);
export const writerPresetPrefix = (name: string) => writerPart(name) + ",";
export const bookPresetSuffix = (book: string) =>
  "," + JSON.stringify(book) + "]";
export const projectPresetKey = (name: string, book: string) =>
  writerPart(name) + bookPresetSuffix(book);
