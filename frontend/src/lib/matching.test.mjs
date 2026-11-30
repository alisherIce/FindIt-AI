import assert from "node:assert/strict";
import { test } from "node:test";
import {
  isPlaceholderLikeTitle,
  MINIMUM_MATCH_SUGGESTION_SCORE,
  normalizeSearchText,
  scorePotentialMatch,
  strongestOppositeMatch
} from "./matching.ts";

function item(overrides = {}) {
  return {
    id: "lost-1",
    item_type: "lost",
    title: "Black pen",
    category: "Stationery",
    campus: "Gachon University",
    country: "South Korea",
    location: "Main Library, first floor",
    latitude: 37.4501,
    longitude: 127.1278,
    description: "",
    created_at: "2026-11-30T09:00:00.000Z",
    ...overrides
  };
}

test("context alone cannot surface a generic item as a match", () => {
  const lost = item();
  const found = item({ id: "found-1", item_type: "found", title: "Blue pen" });

  const scored = scorePotentialMatch(lost, found);

  assert.equal(scored.matchScore, MINIMUM_MATCH_SUGGESTION_SCORE - 1);
  assert.ok(scored.matchReasons.includes("No distinctive item detail shared"));
  assert.equal(strongestOppositeMatch(lost, [found]), null);
});

test("shared distinctive details can produce a useful opposite-type match", () => {
  const lost = item({ title: "Ceramic mug with chipped handle", description: "Small handmade mug." });
  const found = item({
    id: "found-1",
    item_type: "found",
    title: "Mug with chipped handle",
    description: "Found beside the library window."
  });

  const match = strongestOppositeMatch(lost, [found]);

  assert.ok(match);
  assert.ok(match.matchScore >= 60);
  assert.ok(match.matchReasons.some((reason) => reason.includes("chipped") || reason.includes("handle")));
});

test("placeholder titles are excluded from matching", () => {
  assert.equal(isPlaceholderLikeTitle("Test Item"), true);
  assert.equal(strongestOppositeMatch(item({ title: "test" }), [item({ id: "found-1", item_type: "found" })]), null);
});

test("search normalization ignores accents and letter case consistently", () => {
  assert.equal(normalizeSearchText("  CAFÉ İSTANBUL  "), "cafe istanbul");
});
