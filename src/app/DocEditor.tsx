import ArrowLeft from "lucide-react/icons/arrow-left";
import X from "lucide-react/icons/x";
import { useEffect, useRef, useState } from "react";
import { withTitle } from "../core/heading.js";
import { api } from "./api.js";
import { Markdown } from "./Markdown.js";

/**
 * One of the project's docs, open beside the canvas: the markdown on the left,
 * its preview (Mermaid drawn) on the right. Save with the button or Ctrl+S;
 * every save is a new version of the doc.
 */
export function DocEditor(props: {
  path: string;
  name: string;
  /** The View under the Doc, named on the Back button. */
  backTo: string;
  onClose: () => void;
  onSaved: () => void;
  onError: (msg: string) => void;
}) {
  const [text, setText] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [preview, setPreview] = useState("");
  const { path, onSaved, onError } = props;
  const dirty = text !== null && text !== saved;
  const ref = useRef({ text, dirty });
  ref.current = { text, dirty };

  useEffect(() => {
    setText(null);
    api.projectDoc(path).then(
      (d) => (setText(d.text), setSaved(d.text), setPreview(d.text)),
      (e: Error) => onError(e.message),
    );
  }, [path, onError]);

  // Renamed in the Project panel while open: the server set the heading, so set it here too (unsaved edits stay).
  const named = useRef(props.name);
  useEffect(() => {
    if (named.current === props.name) return;
    named.current = props.name;
    const t = (x: string | null) => (x === null ? x : withTitle(x, props.name));
    setText(t);
    setSaved(t);
  }, [props.name]);

  // The preview follows the text after a short pause (Mermaid redraws are slow).
  useEffect(() => {
    if (text === null) return;
    const t = setTimeout(() => setPreview(text), 300);
    return () => clearTimeout(t);
  }, [text]);

  const save = async () => {
    const { text: now, dirty: d } = ref.current;
    if (now === null || !d) return;
    try {
      await api.saveDoc(path, now);
      setSaved(now);
      onSaved();
    } catch (e) {
      onError((e as Error).message);
    }
  };

  return (
    <section className="sv-doc-editor" aria-label={`Doc: ${props.name}`} data-testid="sv-doc-editor">
      <header className="sv-doc-editor-head">
        <button type="button" className="sv-btn sv-doc-back" data-testid="sv-doc-back" onClick={props.onClose}>
          <ArrowLeft size={14} aria-hidden /> Back to {props.backTo}
        </button>
        <h2 title={path}>{props.name}</h2>
        <span className="sv-path">{path}</span>
        {dirty && <span className="sv-save-note">Unsaved</span>}
        <button type="button" className="sv-btn sv-btn-primary" disabled={!dirty} onClick={() => void save()} data-testid="sv-doc-save">
          Save
        </button>
        <button type="button" className="sv-icon-btn" aria-label="Close the doc" onClick={props.onClose}>
          <X size={16} aria-hidden />
        </button>
      </header>
      {text !== null && (
        <div className="sv-doc-editor-body">
          <textarea
            className="sv-doc-source"
            aria-label="Markdown"
            data-testid="sv-doc-source"
            spellCheck
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
                e.preventDefault();
                e.stopPropagation();
                void save();
              }
            }}
          />
          <div className="sv-doc-preview" data-testid="sv-doc-preview">
            <Markdown text={preview} />
          </div>
        </div>
      )}
    </section>
  );
}
