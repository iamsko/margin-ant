// Laying windows out side by side, like Windows Snap.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { ROOM_NAMES } from "../src/components/libraryRooms.ts";
import { itemLabel, openItemWindow } from "../src/windows/itemWindows.ts";
import { itemWindowBounds, layoutRects } from "../src/windows/layout.ts";

const area = { x: 0, y: 0, w: 1921, h: 1040 };

test("two windows split the screen in half and cover it all", () => {
  const [a, b] = layoutRects(2, area);
  assert.deepEqual(a, { x: 0, y: 0, w: 960, h: 1040 });
  assert.deepEqual(b, { x: 960, y: 0, w: 961, h: 1040 });
});

test("three windows make three columns with no gap at the right edge", () => {
  const r = layoutRects(3, area);
  assert.equal(r.length, 3);
  assert.equal(r[2].x + r[2].w, 1921);
});

test("four windows make a 2 by 2 grid inside the work area", () => {
  const r = layoutRects(4, { x: 100, y: 40, w: 1000, h: 800 });
  assert.deepEqual(r.map(q => [q.x, q.y]), [[100, 40], [600, 40], [100, 440], [600, 440]]);
  assert.equal(r[3].x + r[3].w, 1100);
  assert.equal(r[3].y + r[3].h, 840);
});

test("detached windows use the current monitor's work area and DPI, even left of the primary display", () => {
  assert.deepEqual(itemWindowBounds({ x: -1500, y: 40, w: 1500, h: 900 }, 2), {
    width: 718, height: 418, minWidth: 360, minHeight: 320, x: -734, y: 36,
  });
  assert.deepEqual(itemWindowBounds({ x: 0, y: 0, w: 600, h: 500 }, 2), {
    width: 300, height: 250, minWidth: 300, minHeight: 250, x: 0, y: 0,
  });
  assert.deepEqual(itemWindowBounds(), {
    width: 760, height: 820, minWidth: 360, minHeight: 320, center: true,
  });
});

test("native labels preserve item identity and stay compatible with ordinary IDs", () => {
  assert.equal(itemLabel("note", "n_1-a"), "item-note-n_1-a");
  const labels = ["ab", "a.b", "a/b", "a:2f:b", "a📝b"].map(id => itemLabel("note", id));
  assert.equal(new Set(labels).size, labels.length);
  assert.notEqual(itemLabel("book", "ab"), itemLabel("note", "ab"));
});

function nativeBridge(t: TestContext, handler: Parameters<typeof mockIPC>[0]) {
  Object.assign(globalThis, { window: {}, isTauri: true });
  t.after(() => {
    clearMocks();
    Reflect.deleteProperty(globalThis, "window");
    Reflect.deleteProperty(globalThis, "isTauri");
  });
  mockIPC(handler);
}

test("rapid opens create one window and later opens restore and focus it", async t => {
  const id = "n?/📝 &";
  const label = itemLabel("note", id);
  const created: { url: string; label: string; preventOverflow: boolean }[] = [];
  const actions: string[] = [];
  nativeBridge(t, (cmd, args) => {
    if (cmd === "plugin:window|get_all_windows") return created.map(w => w.label);
    if (cmd === "plugin:window|current_monitor") throw new Error("Monitor unavailable");
    if (cmd === "plugin:webview|create_webview_window") {
      created.push((args as { options: typeof created[number] }).options);
    } else if ((args as { label: string }).label === label) actions.push(cmd);
  });
  const open = () => openItemWindow("note", id, "Note");
  assert.deepEqual(await Promise.all([open(), open()]), [true, true]);
  assert.equal(created.length, 1);
  assert.equal(created[0].label, label);
  assert.equal(new URL(created[0].url, "https://localhost").searchParams.get("id"), id);
  assert.equal(created[0].preventOverflow, true);
  assert.equal(await open(), true);
  assert.equal(created.length, 1);
  assert.deepEqual(actions, ["plugin:window|show", "plugin:window|unminimize", "plugin:window|set_focus"]);
});

test("PDF and Writer pop out as distinct room windows with matching titles and routes", async t => {
  const created: { url: string; label: string; title: string; dragDropEnabled?: boolean }[] = [];
  nativeBridge(t, (cmd, args) => {
    if (cmd === "plugin:window|get_all_windows") return created.map(w => w.label);
    if (cmd === "plugin:window|current_monitor") return null;
    if (cmd === "plugin:webview|create_webview_window") {
      created.push((args as { options: typeof created[number] }).options);
    }
  });
  for (const id of ["pdf", "writer", "pdf"] as const) {
    assert.equal(await openItemWindow("room", id, ROOM_NAMES[id]), true);
  }
  assert.deepEqual(created.map(({ label, title, url }) => [label, title, url]), [
    ["item-room-pdf", "PDF", "index.html?item=room&id=pdf"],
    ["item-room-writer", "Writer", "index.html?item=room&id=writer"],
  ]);
  assert.ok(created.every(w => w.dragDropEnabled === false));
  assert.equal(await openItemWindow("room", "calendar", "Calendar"), true);
  assert.equal(await openItemWindow("note", "pdf", "Reading list"), true);
  assert.ok(created.slice(2).every(w => w.dragDropEnabled === undefined));
});

test("failed opens can retry and find a window just created by a different webview", async t => {
  let attempts = 0, focused = false;
  nativeBridge(t, cmd => {
    if (cmd === "plugin:window|get_all_windows") return attempts === 2 ? ["item-room-calendar"] : [];
    if (cmd === "plugin:window|current_monitor") return null;
    if (cmd === "plugin:webview|create_webview_window") {
      attempts++;
      throw new Error("Could not create window");
    }
    if (cmd === "plugin:window|set_focus") focused = true;
  });
  const open = () => openItemWindow("room", "calendar", "Calendar");
  assert.equal(await open(), false);
  assert.equal(await open(), true);
  assert.equal(attempts, 2);
  assert.equal(focused, true);
});
