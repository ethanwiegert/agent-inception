import { deepStrictEqual as assertEquals, ok as assert } from "node:assert/strict";
import { t } from "./i18n.ts";
import {
  captureDimensionsFor,
  computePostcardLayout,
  POSTCARD_ASPECTS,
  POSTCARD_THEMES,
  postcardFilename,
  type Rect,
  sanitizePostcardText,
} from "./postcard.ts";
import { type ChronicleFrame, pickEvictions, selectRecorderMime } from "./sharestudio.ts";

function inside(r: Rect, w: number, h: number): boolean {
  return r.x >= 0 && r.y >= 0 && r.w > 0 && r.h > 0 && r.x + r.w <= w && r.y + r.h <= h;
}

function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

Deno.test("postcard: layout math stays inside bounds with no overlaps across all aspects and themes", () => {
  const expectedRatio: Record<(typeof POSTCARD_ASPECTS)[number], number> = {
    "3:2": 1.5,
    "16:9": 16 / 9,
    "1:1": 1,
    "9:16": 9 / 16,
  };
  for (const aspect of POSTCARD_ASPECTS) {
    const [cw, ch] = captureDimensionsFor(aspect);
    assert(cw >= 320 && ch >= 320 && cw % 2 === 0 && ch % 2 === 0, `${aspect} capture dims even`);
    for (const theme of POSTCARD_THEMES) {
      for (const hasVillagers of [false, true]) {
        const l = computePostcardLayout(aspect, hasVillagers, theme);
        assert(
          Math.abs(l.width / l.height - expectedRatio[aspect]) < 1e-4,
          `${aspect} exact output ratio`,
        );
        assert(inside(l.frame, l.width, l.height), `${aspect}/${theme} frame inside`);
        assert(inside(l.photo, l.width, l.height), `${aspect}/${theme} photo inside`);
        assert(inside(l.footer, l.width, l.height), `${aspect}/${theme} footer inside`);
        assert(inside(l.stamp, l.width, l.height), `${aspect}/${theme} stamp inside`);
        assert(inside(l.textArea, l.width, l.height), `${aspect}/${theme} textArea inside`);
        assert(!overlaps(l.photo, l.footer), `${aspect}/${theme} photo clear of footer`);
        if (l.header) {
          assert(inside(l.header, l.width, l.height), `${aspect}/${theme} header inside`);
          assert(!overlaps(l.header, l.photo), `${aspect}/${theme} header clear of photo`);
        } else {
          assert(!overlaps(l.textArea, l.stamp), `${aspect}/${theme} text clear of stamp`);
        }
        if (l.portraits) {
          assert(inside(l.portraits, l.width, l.height), `${aspect}/${theme} portraits inside`);
          assert(!overlaps(l.photo, l.portraits), `${aspect}/${theme} photo clear of portraits`);
          assert(
            !overlaps(l.textArea, l.portraits),
            `${aspect}/${theme} text clear of portraits`,
          );
        }
      }
    }
  }
});

Deno.test("postcard: sanitizer strips secret MCP links, URLs, and BiDi overrides", () => {
  assertEquals(
    sanitizePostcardText("Visit https://agent-inception.com/mcp/SECRET_TOKEN_12345 today!"),
    "Visit today!",
  );
  assertEquals(
    sanitizePostcardText("Join /mcp/abc123def456 or wss://host.example/tab/xyz987 now"),
    "Join or now",
  );
  assertEquals(
    sanitizePostcardText("Golden\u202E Hollow\u2069\nDay 4"),
    "Golden Hollow Day 4",
  );
  assertEquals(
    postcardFilename("Golden Hollow", 14, "3:2", "png"),
    "golden-hollow-day14-postcard-3x2.png",
  );
  assertEquals(
    postcardFilename("https://example.com/mcp/SECRET12345", 2, "9:16", "mp4", "timelapse"),
    "island-day2-timelapse-9x16.mp4",
  );
});

Deno.test("chronicle: eviction drops oldest routine frames before preserving milestones", () => {
  const frames: ChronicleFrame[] = [
    { id: 1, at: 100, label: "Day 1", jpeg: "", kind: "daily" },
    { id: 2, at: 200, label: "Hamlet", jpeg: "", kind: "village_level" },
    { id: 3, at: 300, label: "Day 2", jpeg: "", kind: "daily" },
    { id: 4, at: 400, label: "Boat launched", jpeg: "", kind: "boat_launch" },
    { id: 5, at: 500, label: "Day 3", jpeg: "", kind: "daily" },
  ];
  // Cap 3 -> must evict 2 oldest routine frames (id 1 and 3), keeping both milestones + Day 3.
  assertEquals(pickEvictions(frames, 3), [1, 3]);
  // Cap 5 -> nothing evicted.
  assertEquals(pickEvictions(frames, 5), []);
  // Cap 1 -> drops all routine frames first, then oldest milestone (id 2), keeping newest milestone (id 4).
  assertEquals(pickEvictions(frames, 1), [1, 3, 5, 2]);
});

Deno.test("sharestudio: recorder MIME selection prefers MP4, falls back to WebM, handles unsupported", () => {
  assertEquals(
    selectRecorderMime((m) => m === "video/mp4;codecs=avc1.42E01E" || m === "video/webm"),
    { mimeType: "video/mp4;codecs=avc1.42E01E", ext: "mp4" },
  );
  assertEquals(
    selectRecorderMime((m) => m === "video/webm;codecs=vp9" || m === "video/webm"),
    { mimeType: "video/webm;codecs=vp9", ext: "webm" },
  );
  assertEquals(selectRecorderMime(() => false), null);
});

Deno.test("sharestudio: Arabic keptCount wraps count/cap ratio in LTR isolate", () => {
  const s = t("share.keptCount", { count: 5, cap: 120 }, "ar");
  assert(s.includes("\u2066\u20685\u2069/\u2068120\u2069\u2069"), s);
});
