import type { Editor } from "@tiptap/core";
import type { Transaction } from "@tiptap/pm/state";
import { AlignCenter, AlignLeft, AlignRight, X } from "lucide-react";
import { useEffect, useEffectEvent, useId, useRef, useState } from "react";
import type { OwnText } from "./direction";
import {
  changePicture,
  pictureOf,
  readAlt,
  removePicture,
  type Align,
} from "./figure";
import { movesOf } from "./changedText";
import { pictureSource } from "./pictureSource";
import { onEscape } from "./ui";
import { t } from "./i18n";

// i18n: name
const sides = [
  { value: "left", name: "Left", Icon: AlignLeft },
  { value: "center", name: "Centered", Icon: AlignCenter },
  { value: "right", name: "Right", Icon: AlignRight },
] as const;

/** What a picture shows, and its size and place on the page. */
export function PictureDialog({
  editor,
  at,
  own,
  close,
}: {
  editor: Editor;
  /** Where its figure starts when the dialog opens. */
  at: number;
  /** The language and direction of the project's own words. */
  own: OwnText;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null),
    place = useRef(at);
  const [picture] = useState(() => {
    const node = editor.state.doc.nodeAt(at);
    return node?.type.name === "figure" ? pictureOf(node) : undefined;
  });
  const [alt, describe] = useState(picture?.alt ?? ""),
    [plain, decorate] = useState(picture?.alt === ""),
    [percent, resize] = useState(picture?.percent ?? 100),
    [align, move] = useState<Align>(picture?.align ?? "center"),
    [src, show] = useState("");
  const hint = useId();
  useEffect(() => {
    if (picture) void pictureSource(picture.src).then(show);
  }, [picture]);
  const missing = useEffectEvent(() => {
    if (!picture) close();
  });
  useEffect(() => {
    missing();
    dialog.current?.showModal();
    // Others may write above the picture meanwhile.
    const follow = ({ transaction }: { transaction: Transaction }) => {
      if (transaction.docChanged)
        place.current = movesOf(transaction).map(place.current, 1);
    };
    editor.on("transaction", follow);
    return () => void editor.off("transaction", follow);
  }, [editor]);
  if (!picture) return null;
  const leave = () => {
    dialog.current?.close();
    close();
    if (!editor.isDestroyed) editor.view.focus();
  };
  return (
    <dialog
      ref={dialog}
      className="picture-dialog"
      aria-label={t("Picture")}
      onKeyDown={onEscape(leave)}
      onCancel={(e) => {
        e.preventDefault();
        leave();
      }}
    >
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          const text = readAlt(alt.trim());
          changePicture(editor, place.current, {
            alt: plain ? "" : text || null,
            percent: percent === 100 ? null : percent,
            align: align === "center" ? null : align,
          });
          leave();
        }}
      >
        <div className="bar">
          <h2>{t("Picture")}</h2>
          <button type="button" title={t("Close")} onClick={leave}>
            <X />
          </button>
        </div>
        {src && <img src={src} alt={picture.alt ?? ""} />}
        <label>
          {t("Description")}
          <textarea
            autoFocus
            rows={3}
            maxLength={2000}
            {...own}
            value={plain ? "" : alt}
            disabled={plain}
            aria-describedby={hint}
            onChange={(e) => describe(e.target.value)}
          />
        </label>
        <small id={hint}>
          {t(
            "Say what the picture shows. Screen readers and e-readers read this aloud to people who can’t see it. A caption is part of the page, and you write it below the picture.",
          )}
        </small>
        <label className="check">
          <input
            type="checkbox"
            checked={plain}
            onChange={(e) => decorate(e.target.checked)}
          />
          {t("Only decoration, needs no description")}
        </label>
        <label>
          {t("Width: {n}% of the text", { n: percent })}
          <input
            type="range"
            min={10}
            max={100}
            step={5}
            value={percent}
            aria-valuetext={t("{n} percent", { n: percent })}
            onChange={(e) => resize(Number(e.target.value))}
          />
        </label>
        <fieldset className="picture-sides">
          <legend>{t("Position")}</legend>
          {sides.map(({ value, name, Icon }) => (
            <label key={value}>
              <input
                type="radio"
                name="side"
                value={value}
                checked={align === value}
                onChange={() => move(value)}
              />
              <Icon aria-hidden="true" />
              {t(name)}
            </label>
          ))}
        </fieldset>
        <div className="buttons">
          <button
            type="button"
            className="danger"
            onClick={() => {
              dialog.current?.close();
              close();
              removePicture(editor, place.current);
            }}
          >
            {t("Remove picture")}
          </button>
          <div className="grow" />
          <button type="button" className="secondary" onClick={leave}>
            {t("Cancel")}
          </button>
          <button className="primary">{t("Save")}</button>
        </div>
      </form>
    </dialog>
  );
}
