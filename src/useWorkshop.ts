import {
  useEffect,
  useEffectEvent,
  useState,
  useSyncExternalStore,
} from "react";
import { cloud, modelList, ollamaContext } from "./generation";
import { useKept } from "./kept";
import { ask } from "./ui";
import type { Studio } from "./store";
import {
  automatic,
  note,
  preview,
  queue,
  submit,
  submitting,
} from "./workQueue";
import { agents, clean, sceneTask, type Agent, type Work } from "./workTasks";
import { plural, t } from "./i18n";

const none = { jobs: [], paused: false, stats: [] };

/** What the Workshop page shows and remembers between visits. */
export function useWorkshop(s: Studio) {
  const at = (name: string) => "workshop-" + name + ":" + s.epoch;
  const [models, setModels] = useKept<string[]>(at("models"), []),
    [model, choose, chosen] = useKept(at("model"), ""),
    [contextSize, setContextSize] = useState(ollamaContext),
    [checking, check] = useState(false);
  const [profile, pick] = useKept(at("profile"), ""),
    [picked, select] = useKept<Agent>(at("agent"), "Dialogue editor"),
    [prompt, type] = useKept(
      at("prompt"),
      // not translated: a prompt
      "Identify dialogue that breaks character and suggest alternatives.",
    ),
    [style, guide] = useKept(at("style"), false),
    [memory, remember] = useKept(at("memory"), true),
    [lang, locale] = useKept(at("lang"), "el");
  const state = useSyncExternalStore(queue.subscribe, queue.get) ?? none,
    message = useSyncExternalStore(note.subscribe, note.get),
    show = useSyncExternalStore(preview.subscribe, preview.get),
    busy = useSyncExternalStore(submitting.subscribe, submitting.get),
    auto = useSyncExternalStore(automatic.subscribe, automatic.get);
  const assistant = s.p.assistants?.find((a) => a.id === profile);
  const agent =
    picked === "Game designer" && !s.gameTools ? "Dialogue editor" : picked;

  function refreshModels() {
    check(true);
    return modelList()
      .then(({ names, context }) => {
        setModels(names);
        setContextSize(context);
        choose(names.includes(chosen()) ? chosen() : names[0] || "");
      })
      .catch(() => {
        setModels([]);
        choose("");
      })
      .finally(() => check(false));
  }
  const load = useEffectEvent(() => void refreshModels());
  useEffect(() => load(), []);

  /** A request to the chosen specialist about one scene. */
  const task = (row: Studio["row"], kind: string) =>
    sceneTask(
      row,
      kind,
      [
        agents[agent],
        assistant?.body,
        prompt,
        style
          ? "Infer and match the style of the writer’s sample below. Keep sentence rhythm, idioms and comic timing.\n" +
            s.rows
              .slice(0, s.rows.indexOf(row) + 1)
              .map((r) => clean(r.scene.body))
              .join("\n")
              .slice(-3800)
          : "",
        kind === "Revision"
          ? "Return only the full revised scene in Markdown, with no commentary." // not translated: a prompt
          : "",
      ]
        .filter(Boolean)
        .join("\n"),
    );
  /** Sends work after asking, or shows what the first request would contain. */
  async function send(tasks: Work[], show = false) {
    if (!tasks.length || !model)
      return note.set(t("Choose an available model and at least one source."));
    if (
      !show &&
      cloud(model) &&
      !(await ask({
        title: t("Send to {model}?", { model }),
        body: plural(tasks.length, {
          one: "{n} request with scene context and selected material will be sent.",
          other:
            "{n} requests with scene context and selected material will be sent.",
        }),
        confirm: t("Send"),
      }))
    )
      return;
    await submit(s, tasks, model, { memory, show });
  }
  return {
    models,
    model,
    choose,
    checking,
    refreshModels,
    contextSize,
    profile,
    pick,
    assistant,
    agent,
    select,
    prompt,
    type,
    style,
    guide,
    memory,
    remember,
    lang,
    locale,
    auto,
    submitting: busy,
    submit: send,
    task,
    state,
    message,
    show,
  };
}
