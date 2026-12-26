import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

const base = new URL("../public/documents/", import.meta.url);
const resource = (file: string) => readFileSync(new URL(file, base));

test("the application includes real local editors and the separate PDF recognition worker", () => {
  for (const module of ["writer/engine", "pdf/engine", "pdf/recognition"]) {
    const bytes = resource(module + "_bg.wasm");
    assert.equal(bytes.subarray(0, 8).toString("hex"), "0061736d01000000");
    assert.ok(bytes.length > 100_000);
    assert.ok(resource(module + ".js").toString().includes(module.split("/")[1] + "_bg.wasm"));
  }
  for (const kind of ["writer", "pdf"]) {
    const html = resource(kind + "/index.html").toString();
    assert.match(html, /connect-src 'self' blob: data:/);
    assert.doesNotMatch(html, /(?:href|src)="https?:/i);
    assert.ok(html.includes('<script type="module" src="../load.js">'));
  }
});

test("the bundled PDF models match the checksums expected by the OCR runtime", () => {
  const models = {
    detection: "a917b23dbd9524b465df7e922641b3ff2981623df4ded5a0234004ef2fee7cfe",
    recognition: "86c145c2edb96c8caed5b1ebb8f44d706408922211451c309c625157dd6061c5",
  };
  for (const [name, digest] of Object.entries(models)) {
    assert.equal(createHash("sha256").update(resource(`pdf/models/text-${name}.onnx`)).digest("hex"), digest);
  }
  const notices = resource("notices.txt").toString();
  assert.match(notices, /ArtCraft Team and the PdfCraft contributors/);
  assert.match(notices, /ArtCraft Team and the WordCraft contributors/);
  assert.match(notices, /CC-BY-SA-4.0/);
});
