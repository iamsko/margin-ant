import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Editor } from "@tiptap/react";
import { arrangePictures, deletePictures, pickedPictures, pictureParts } from "../extensions/pictureGroup";

/** What you can do with several pictures at once. It sits above them, inside the page. */
export function PictureGroupBar({ editor }: { editor: Editor }) {
  const bar = useRef<HTMLDivElement | null>(null);
  const [picked, setPicked] = useState<number[]>([]);

  useEffect(() => {
    // A new list each time something changes, so the bar follows pictures that were moved.
    const read = () => setPicked(was => { const now = pickedPictures(editor.state); return now.length || was.length ? now.slice() : was; });
    read();
    editor.on("transaction", read);
    return () => { editor.off("transaction", read); };
  }, [editor]);

  const shown = picked.length > 1;
  useLayoutEffect(() => {
    if (!shown) return;
    const page = bar.current?.offsetParent, scroll = editor.view.dom.closest<HTMLElement>(".editor-scroll");
    if (!page || !scroll) return;
    const put = () => {
      const el = bar.current;
      const boxes = picked.map(p => pictureParts(editor.view, p)?.frame.getBoundingClientRect()).filter(r => r !== undefined);
      if (!el || !boxes.length) return;
      const at = page.getBoundingClientRect(), area = scroll.getBoundingClientRect();
      const left = Math.min(...boxes.map(r => r.left)), top = Math.min(...boxes.map(r => r.top)), bottom = Math.max(...boxes.map(r => r.bottom));
      const above = top - el.offsetHeight - 12, below = bottom + 12;
      const y = above >= area.top + 4 ? above : below + el.offsetHeight <= area.bottom - 4 ? below : Math.max(area.top + 8, above);
      const x = Math.max(area.left + 8, Math.min(left, area.left + scroll.clientWidth - el.offsetWidth - 8));
      el.style.transform = `translate(${Math.round(x - at.left)}px, ${Math.round(y - at.top)}px)`;
    };
    put();
    // Once more when the pictures have been drawn in their new places.
    const frame = requestAnimationFrame(put);
    scroll.addEventListener("scroll", put, { passive: true });
    window.addEventListener("resize", put);
    return () => { cancelAnimationFrame(frame); scroll.removeEventListener("scroll", put); window.removeEventListener("resize", put); };
  }, [shown, picked, editor]);

  if (!shown) return null;
  return <div ref={bar} className="note-pic-bar is-group" role="toolbar" aria-label={`${picked.length} pictures`} contentEditable={false}
    onMouseDown={e => e.preventDefault()} data-testid="picture-group-bar">
    <span className="note-pic-count">{picked.length} pictures</span>
    <button type="button" onClick={() => arrangePictures(editor.view, "row")} data-testid="pictures-row">Side by side</button>
    <button type="button" onClick={() => arrangePictures(editor.view, "column")} data-testid="pictures-column">Stack</button>
    <button type="button" onClick={() => deletePictures(editor.view)} data-testid="pictures-delete">Delete</button>
  </div>;
}
