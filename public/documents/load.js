// Only local, versioned resources embedded in the installed app are used.
const canvas = document.querySelector("canvas");
const channel = canvas.id === "pdfcraft" ? "pdfcraft" : "wordcraft";
function activate() {
  // Pointer events in a separate document don't bubble to the pane.
  const frame = window.frameElement;
  if (frame) frame.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
}
window.addEventListener("pointerdown", activate, true);
window.addEventListener("focus", activate);
// The engines ask the page whether the computer is dark. Answer with the app's own theme instead, and tell them when it
// changes, so PDF and Writer match the rest of the app.
const app = window.parent.document.documentElement;
const dark = () => app.dataset.scheme === "dark";
const ask = window.matchMedia.bind(window);
const asked = new Set();
window.matchMedia = (query) => {
  const real = ask(query), kind = /prefers-color-scheme:\s*(dark|light)/.exec(query)?.[1];
  if (!kind) return real;
  const answer = new EventTarget();
  Object.defineProperties(answer, {
    media: { value: query },
    matches: { get: () => dark() === (kind === "dark") },
    onchange: { value: null, writable: true },
    addListener: { value: (f) => answer.addEventListener("change", f) },
    removeListener: { value: (f) => answer.removeEventListener("change", f) },
  });
  asked.add(answer);
  return answer;
};
const paint = () => { document.body.style.background = dark() ? "#202125" : "#f6f5f3"; };
paint();
new MutationObserver(() => {
  paint();
  for (const answer of asked) {
    const change = new Event("change");
    Object.defineProperties(change, { matches: { value: answer.matches }, media: { value: answer.media } });
    answer.dispatchEvent(change);
    answer.onchange?.(change);
  }
}).observe(app, { attributes: true, attributeFilter: ["data-scheme"] });
try {
  const { default: init } = await import(new URL("./engine.js", document.baseURI).href);
  await init();
} catch (error) {
  console.error("Local document engine failed to start", error);
  window.parent.postMessage({ type: channel + ":failed" }, location.origin);
}
