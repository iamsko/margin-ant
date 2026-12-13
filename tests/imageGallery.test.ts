import test from "node:test";
import assert from "node:assert/strict";
import {
  aspectRatioCss,
  clampColumns,
  createGalleryData,
  defaultGalleryForCount,
  moveGalleryItem,
  nextImageFrame,
  parseGalleryData,
  removeGalleryItem,
  snapImageWidth,
} from "../src/lib/imageGalleryModel.ts";
import { markdownToHtml } from "../src/lib/markdown.ts";

test("defaultGalleryForCount picks balanced layouts by photo count", () => {
  assert.deepEqual(defaultGalleryForCount(2), { layout: "row", columns: 2, aspect: "auto" });
  assert.deepEqual(defaultGalleryForCount(3), { layout: "row", columns: 3, aspect: "4:3" });
  assert.deepEqual(defaultGalleryForCount(4), { layout: "grid", columns: 2, aspect: "4:3" });
  assert.deepEqual(defaultGalleryForCount(6), { layout: "grid", columns: 3, aspect: "4:3" });
  assert.deepEqual(defaultGalleryForCount(9), { layout: "masonry", columns: 3, aspect: "auto" });
});

test("createGalleryData filters empty sources and fills defaults", () => {
  const g = createGalleryData([
    { src: "http://folio-media.localhost/a.png", alt: "First" },
    { src: "   " },
    { src: "http://folio-media.localhost/b.jpg", caption: "Second" },
  ]);
  assert.equal(g.items.length, 2);
  assert.equal(g.layout, "row");
  assert.equal(g.columns, 2);
  assert.equal(g.frame, "clean");
  assert.equal(g.gap, "normal");
  assert.equal(g.items[0].alt, "First");
  assert.equal(g.items[1].caption, "Second");
  assert.ok(g.items[0].id.length > 0);
});

test("parseGalleryData recovers safely from partial or invalid data", () => {
  const parsed = parseGalleryData({
    layout: "bogus",
    columns: 99,
    aspect: "16:9",
    frame: "lifted",
    gap: "tight",
    caption: "Trip",
    items: [
      { id: "p1", src: "http://folio-media.localhost/1.png", alt: "One", caption: "Cap 1" },
      { src: "" },
      null,
    ],
  });
  assert.equal(parsed.layout, "row");
  assert.equal(parsed.columns, 4);
  assert.equal(parsed.aspect, "16:9");
  assert.equal(parsed.frame, "lifted");
  assert.equal(parsed.gap, "tight");
  assert.equal(parsed.caption, "Trip");
  assert.equal(parsed.items.length, 1);
  assert.equal(parsed.items[0].id, "p1");
});

test("moveGalleryItem and removeGalleryItem update item order without mutating", () => {
  const items = [
    { id: "a", src: "1.png", alt: "", caption: "" },
    { id: "b", src: "2.png", alt: "", caption: "" },
    { id: "c", src: "3.png", alt: "", caption: "" },
  ];
  const moved = moveGalleryItem(items, 0, 2);
  assert.deepEqual(moved.map((i) => i.id), ["b", "c", "a"]);
  assert.deepEqual(items.map((i) => i.id), ["a", "b", "c"]);

  const removed = removeGalleryItem(moved, "c");
  assert.deepEqual(removed.map((i) => i.id), ["b", "a"]);
});

test("snapImageWidth snaps near editorial stops and clamps bounds", () => {
  assert.deepEqual(snapImageWidth(395, 800), { width: 400, snappedPct: 50 });
  assert.deepEqual(snapImageWidth(520, 800), { width: 520, snappedPct: null });
  assert.deepEqual(snapImageWidth(792, 800), { width: 800, snappedPct: 100 });
  assert.deepEqual(snapImageWidth(40, 800), { width: 120, snappedPct: null });
});

test("nextImageFrame cycles clean -> framed -> lifted -> clean", () => {
  assert.equal(nextImageFrame("clean"), "framed");
  assert.equal(nextImageFrame("framed"), "lifted");
  assert.equal(nextImageFrame("lifted"), "clean");
});

test("clampColumns and aspectRatioCss handle edge cases", () => {
  assert.equal(clampColumns(1), 2);
  assert.equal(clampColumns(10), 4);
  assert.equal(aspectRatioCss("auto"), undefined);
  assert.equal(aspectRatioCss("4:3"), "4 / 3");
  assert.equal(aspectRatioCss("16:9"), "16 / 9");
});

test("markdownToHtml parses folio-gallery fenced blocks and image frame metadata", () => {
  const galleryPayload = createGalleryData(
    [
      { id: "a", src: "http://folio-media.localhost/one.png", alt: "One", caption: "First" },
      { id: "b", src: "http://folio-media.localhost/two.jpg", alt: "Two", caption: "" },
    ],
    { layout: "grid", columns: 2, aspect: "4:3", frame: "lifted", caption: "Weekend" }
  );

  const md = [
    `![Hero](http://folio-media.localhost/hero.png) <!-- folio-img:{"align":"center","frame":"framed","width":480} -->`,
    "",
    "```folio-gallery",
    JSON.stringify(galleryPayload),
    "```",
  ].join("\n");

  const html = markdownToHtml(md);
  assert.match(html, /data-frame="framed"/);
  assert.match(html, /data-width="480"/);
  assert.match(html, /data-type="image-gallery"/);
  assert.match(html, /data-image-gallery="true"/);
  assert.match(html, /one\.png/);
  assert.match(html, /two\.jpg/);
});
