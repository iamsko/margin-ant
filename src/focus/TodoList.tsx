// A plain to-do list: things you need to do so you don't forget them. Nothing more.
import { useRef, useState } from "react";
import { Check, Plus, X } from "lucide-react";
import type { Todo } from "./focusStore";

export function TodoList({ todos, onChange }: { todos: Todo[]; onChange: (todos: Todo[]) => void }) {
  const [text, setText] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const open = todos.filter(t => !t.done), done = todos.filter(t => t.done);
  const add = () => {
    const t = text.trim();
    if (!t) return;
    onChange([...todos, { id: `${Date.now()}`, text: t, done: false }]);
    setText("");
  };
  const row = (t: Todo) => (
    <li key={t.id} className="todo" data-done={t.done || undefined}>
      <button type="button" className="todo-check" role="checkbox" aria-checked={t.done} aria-label={`Done: ${t.text}`}
        onClick={() => onChange(todos.map(x => x.id === t.id ? { ...x, done: !x.done } : x))}>
        <Check size={13} strokeWidth={3} />
      </button>
      <span className="todo-text">{t.text}</span>
      <button type="button" className="todo-remove" aria-label={`Remove ${t.text}`} onClick={() => onChange(todos.filter(x => x.id !== t.id))}><X size={14} /></button>
    </li>
  );
  return (
    <section className="todos" aria-label="To do">
      <header className="todos-head">
        <h2>To do</h2>
        <span>{open.length ? `${open.length} left` : todos.length ? "All done" : ""}</span>
      </header>
      <div className="todos-add" onClick={() => input.current?.focus()}>
        <span className="todos-plus" aria-hidden="true"><Plus size={16} strokeWidth={2.4} /></span>
        <input ref={input} value={text} onChange={e => setText(e.target.value)} placeholder="Something you need to do"
          aria-label="Add a to-do" onKeyDown={e => { e.stopPropagation(); if (e.key === "Enter") add(); }} />
      </div>
      <ul className="todos-list">{open.map(row)}</ul>
      {done.length > 0 && (
        <>
          <div className="todos-done-head"><span>Done</span>
            <button type="button" onClick={() => onChange(open)}>Clear</button></div>
          <ul className="todos-list">{done.map(row)}</ul>
        </>
      )}
      {!todos.length && <p className="todos-empty">Write down what you need to get done, so it isn’t on your mind.</p>}
    </section>
  );
}
