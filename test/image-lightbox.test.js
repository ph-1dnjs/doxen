import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { clampZoom, isZoomableImage } from "../client/image-lightbox.js";
import { loadConfig } from "../src/config.js";
import { siteFiles } from "../src/build.js";

test("clampZoom keeps scale within valid bounds", () => {
  assert.equal(clampZoom(0.1), 0.5);
  assert.equal(clampZoom(1.25), 1.25);
  assert.equal(clampZoom(10), 4);
  assert.equal(clampZoom(NaN), 1);
});

test("isZoomableImage skips linked, opted-out, and diagram images", () => {
  const makeImg = ({ src = "./a.png", optedOut = false, closestMatch = null } = {}) => ({
    tagName: "IMG",
    getAttribute: (name) => (name === "src" ? src : null),
    hasAttribute: (name) => name === "data-no-lightbox" && optedOut,
    closest: () => closestMatch,
  });

  assert.equal(isZoomableImage(makeImg()), true);
  assert.equal(isZoomableImage(makeImg({ src: "" })), false);
  assert.equal(isZoomableImage(makeImg({ optedOut: true })), false);
  assert.equal(isZoomableImage(makeImg({ closestMatch: {} })), false);
});

test("siteFiles bundles /image-lightbox.js", async () => {
  const config = await loadConfig(path.resolve("examples"));
  const files = await siteFiles(config);
  assert.equal(files.has("/image-lightbox.js"), true);
});
