export type MatchableItem = {
  id: string;
  item_type: "lost" | "found";
  title: string;
  category: string;
  campus: string;
  country?: string;
  location: string;
  latitude?: number | null;
  longitude?: number | null;
  description: string;
  occurred_at?: string;
  created_at: string;
};

export type ScoredMatch<T extends MatchableItem = MatchableItem> = T & {
  matchScore: number;
  matchReasons: string[];
};

export const MINIMUM_MATCH_SUGGESTION_SCORE = 25;
export const STRONG_MATCH_SCORE = 60;

const IGNORED_MATCH_WORDS = new Set([
  "the", "and", "for", "with", "near", "from", "was", "were", "this", "that", "have", "has", "its", "item", "found", "lost"
]);

const GENERIC_ITEM_WORDS = new Set([
  "pen", "pencil", "phone", "wallet", "key", "keys", "card", "case", "bag", "book", "bottle", "umbrella", "charger", "earbuds", "headphones", "laptop", "tablet", "watch", "glasses", "id", "item", "black", "white", "red", "blue", "green", "yellow", "orange", "purple", "pink", "brown", "gray", "grey", "silver", "gold", "clear", "dark", "light"
]);

const COMMON_PLACEHOLDER_TITLES = new Set(["test", "testitem", "testing", "asdf", "qwerty", "placeholder", "sampleitem"]);

export function normalizeSearchText(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function matchingWords(value: string) {
  return new Set(
    normalizeSearchText(value)
      .split(/[^\p{L}\p{N}]+/u)
      .filter((word) => word.length > 2 && !IGNORED_MATCH_WORDS.has(word))
  );
}

function distanceInKm(a: MatchableItem, b: MatchableItem) {
  if (a.latitude == null || a.longitude == null || b.latitude == null || b.longitude == null) return null;
  const radians = (degrees: number) => degrees * Math.PI / 180;
  const latitudeDelta = radians(b.latitude - a.latitude);
  const longitudeDelta = radians(b.longitude - a.longitude);
  const arc = Math.sin(latitudeDelta / 2) ** 2
    + Math.cos(radians(a.latitude)) * Math.cos(radians(b.latitude)) * Math.sin(longitudeDelta / 2) ** 2;
  const safeArc = Math.min(1, Math.max(0, arc));
  return 6371 * 2 * Math.atan2(Math.sqrt(safeArc), Math.sqrt(1 - safeArc));
}

export function isPlaceholderLikeTitle(title: string) {
  const normalized = normalizeSearchText(title).replace(/[^a-z0-9]/g, "");
  return COMMON_PLACEHOLDER_TITLES.has(normalized) || (/^[a-z]{5,}$/.test(normalized) && !/[aeiouy]/.test(normalized));
}

export function scorePotentialMatch<T extends MatchableItem>(source: T, candidate: T): ScoredMatch<T> {
  const reasons: string[] = [];
  let score = 0;
  if (isPlaceholderLikeTitle(source.title) || isPlaceholderLikeTitle(candidate.title)) {
    return { ...candidate, matchScore: 0, matchReasons: ["A clear item name is needed before reports can be compared."] };
  }
  if (normalizeSearchText(candidate.category) === normalizeSearchText(source.category)) {
    score += 22;
    reasons.push("Same category");
  }
  const sourceWords = new Set([...matchingWords(source.title + " " + source.description)].filter((word) => !GENERIC_ITEM_WORDS.has(word)));
  const candidateWords = new Set([...matchingWords(candidate.title + " " + candidate.description)].filter((word) => !GENERIC_ITEM_WORDS.has(word)));
  const sharedWords = [...candidateWords].filter((word) => sourceWords.has(word));
  if (sharedWords.length && sourceWords.size && candidateWords.size) {
    const overlap = sharedWords.length / (sourceWords.size + candidateWords.size - sharedWords.length);
    score += Math.round(overlap * 35);
    const visibleSharedWords = sharedWords.slice(0, 3).join(", ");
    reasons.push(sharedWords.length === 1 ? "Shared detail: " + visibleSharedWords : "Shared details: " + visibleSharedWords);
  } else {
    reasons.push("No distinctive item detail shared");
  }
  if (normalizeSearchText(candidate.campus) === normalizeSearchText(source.campus)) {
    score += 12;
    reasons.push("Same campus");
  }
  if (source.country && candidate.country && normalizeSearchText(source.country) === normalizeSearchText(candidate.country)) {
    score += 3;
    reasons.push("Same country");
  }
  const sourceLocationWords = matchingWords(source.location);
  const candidateLocationWords = matchingWords(candidate.location);
  const sharedLocationWords = [...candidateLocationWords].filter((word) => sourceLocationWords.has(word));
  const sameLocation = normalizeSearchText(source.location) === normalizeSearchText(candidate.location);
  if (source.location.trim() && candidate.location.trim() && (sameLocation || sharedLocationWords.length > 0)) {
    const locationOverlap = sameLocation ? 1 : sharedLocationWords.length / Math.max(sourceLocationWords.size, candidateLocationWords.size, 1);
    score += Math.round(locationOverlap * 8);
    reasons.push(sameLocation ? "Same reported location" : "Similar location details");
  }
  const distance = distanceInKm(source, candidate);
  if (distance != null) {
    if (distance <= 0.5) {
      score += 15;
      reasons.push("Within 500 m");
    } else if (distance <= 2) {
      score += 12;
      reasons.push("About " + (distance < 1 ? Math.round(distance * 1000) + " m" : distance.toFixed(1) + " km") + " away");
    } else if (distance <= 10) {
      score += 7;
      reasons.push("About " + Math.round(distance) + " km away");
    } else if (distance <= 25) {
      score += 3;
      reasons.push("Within " + Math.round(distance) + " km");
    }
  }
  const sourceTime = Date.parse(source.occurred_at ?? source.created_at);
  const candidateTime = Date.parse(candidate.occurred_at ?? candidate.created_at);
  if (Number.isFinite(sourceTime) && Number.isFinite(candidateTime)) {
    const daysApart = Math.abs(sourceTime - candidateTime) / 86400000;
    if (daysApart <= 1) {
      score += 5;
      reasons.push("Reported within a day");
    } else if (daysApart <= 3) {
      score += 4;
      reasons.push("Reported within 3 days");
    } else if (daysApart <= 7) {
      score += 3;
      reasons.push("Reported within a week");
    } else if (daysApart <= 30) {
      score += 1;
      reasons.push("Reported within a month");
    }
  }

  // Context alone can narrow a search, but it cannot make a useful match suggestion.
  const confidenceLimitedScore = sharedWords.length
    ? score
    : Math.min(score, MINIMUM_MATCH_SUGGESTION_SCORE - 1);
  return { ...candidate, matchScore: Math.min(100, confidenceLimitedScore), matchReasons: reasons };
}

export function strongestOppositeMatch<T extends MatchableItem>(item: T, items: readonly T[]): ScoredMatch<T> | null {
  if (isPlaceholderLikeTitle(item.title)) return null;
  return items
    .filter((candidate) => candidate.id !== item.id && candidate.item_type !== item.item_type && !isPlaceholderLikeTitle(candidate.title))
    .map((candidate) => scorePotentialMatch(item, candidate))
    .filter((candidate) => candidate.matchScore >= STRONG_MATCH_SCORE)
    .sort((a, b) => b.matchScore - a.matchScore)[0] ?? null;
}
