import { POPULAR_PACKAGES } from "../data/popularPackages.ts";

export interface TyposquatMatch {
  target: string;
  reason: "edit-distance" | "scope-confusion";
  distance: number;
}

const MIN_EDIT_DISTANCE_LENGTH = 4;
const TWO_EDIT_MIN_LENGTH = 8;
const MAX_EDIT_DISTANCE = 2;

function findFlattenedScope(packageName: string, candidates: readonly string[]): string | undefined {
  for (const candidate of candidates) {
    if (!candidate.startsWith("@")) continue;
    const unscoped = candidate.slice(1);
    if (unscoped.replace("/", "-") === packageName || unscoped.replace("/", "") === packageName) return candidate;
  }
}

const popular = new Set(POPULAR_PACKAGES);

export function findTyposquatCandidate(
  packageName: string,
  popularPackages: readonly string[] = POPULAR_PACKAGES
): TyposquatMatch | null {
  const bundled = popularPackages === POPULAR_PACKAGES;
  if ((bundled ? popular : new Set(popularPackages)).has(packageName)) return null;

  const scoped = packageName.startsWith("@");
  if (!scoped) {
    // Flattening a scope can make a different registry name look like the original.
    const target = findFlattenedScope(packageName, popularPackages);
    if (target !== undefined) return { target, reason: "scope-confusion", distance: 0 };
  }

  // Short names collide too often to compare by edit distance.
  if (packageName.length < MIN_EDIT_DISTANCE_LENGTH) return null;

  const sharedScope = scoped ? packageName.slice(0, packageName.indexOf("/") + 1) : "";
  const packageMask = characterMask(packageName);
  let best: TyposquatMatch | null = null;
  let bestDistance = MAX_EDIT_DISTANCE + 1;

  function compare(a: string, b: string, target: string): void {
    const length = Math.max(a.length, b.length);
    if (length < MIN_EDIT_DISTANCE_LENGTH) return;

    // The corpus is popularity-ordered; only a strictly closer match replaces the first.
    const limit = Math.min(bestDistance - 1, length < TWO_EDIT_MIN_LENGTH ? 1 : MAX_EDIT_DISTANCE);
    if (Math.abs(a.length - b.length) > limit) return;

    const leftMask = a === packageName ? packageMask : characterMask(a);
    const rightMask = characterMask(b);
    if (tooManyMissing(leftMask & ~rightMask, limit) || tooManyMissing(rightMask & ~leftMask, limit)) return;

    const distance = damerauLevenshtein(a, b, limit);
    if (distance !== null) {
      bestDistance = distance;
      best = { target, reason: "edit-distance", distance };
    }
  }

  const sharedBase = packageName.slice(sharedScope.length);
  for (const target of popularPackages) {
    if (sharedScope && target.startsWith(sharedScope)) {
      compare(sharedBase, target.slice(sharedScope.length), target);
    } else if (!scoped && target.startsWith("@")) {
      const [prefix, base] = target.slice(1).split("/");
      const dashedPrefix = prefix + "-";
      if (packageName.startsWith(prefix)) {
        // A shared scope cannot make a short basename eligible for more edits.
        if (packageName.startsWith(dashedPrefix)) {
          compare(packageName.slice(dashedPrefix.length), base, target);
        }
        compare(packageName.slice(prefix.length), base, target);
      } else {
        compare(packageName, dashedPrefix + base, target);
        compare(packageName, prefix + base, target);
      }
    } else {
      compare(packageName, target, target);
    }
    if (bestDistance === 1) break;
  }
  return best;
}

function characterMask(text: string): number {
  let mask = 0;
  for (let i = 0; i < text.length; i += 1) mask |= 1 << text.charCodeAt(i);
  return mask;
}

function tooManyMissing(bits: number, limit: number): boolean {
  while (bits !== 0 && limit > 0) {
    bits &= bits - 1;
    limit -= 1;
  }
  return bits !== 0;
}

// Optimal string alignment distance (Damerau-Levenshtein with adjacent
// transpositions). Returns null when the distance exceeds maxDistance.
export function damerauLevenshtein(a: string, b: string, maxDistance: number): number | null {
  const limit = Math.floor(maxDistance);
  if (!(Math.abs(a.length - b.length) <= limit)) return null;
  if (a === b) return 0;
  if (a.length === 0 || b.length === 0) return a.length + b.length;

  const beyondLimit = limit + 1;
  let previousPrevious = new Array<number>(b.length + 1);
  let previous = new Array<number>(b.length + 1);
  let current = new Array<number>(b.length + 1);
  for (let column = 0; column <= Math.min(b.length, beyondLimit); column += 1) previous[column] = column;

  for (let row = 1; row <= a.length; row += 1) {
    const first = Math.max(1, row - limit);
    const last = Math.min(b.length, row + limit);
    current[first - 1] = first === 1 ? row : beyondLimit;

    let rowMinimum = beyondLimit;
    for (let column = first; column <= last; column += 1) {
      const substitutionCost = a[row - 1] === b[column - 1] ? 0 : 1;
      let cost = Math.min(previous[column] + 1, current[column - 1] + 1, previous[column - 1] + substitutionCost);
      if (row > 1 && column > 1 && a[row - 1] === b[column - 2] && a[row - 2] === b[column - 1]) {
        cost = Math.min(cost, previousPrevious[column - 2] + 1);
      }
      current[column] = cost;
      rowMinimum = Math.min(rowMinimum, cost);
    }

    if (rowMinimum > limit) return null;
    current[last + 1] = beyondLimit;
    const reusable = previousPrevious;
    previousPrevious = previous;
    previous = current;
    current = reusable;
  }

  const distance = previous[b.length];
  return distance <= limit ? distance : null;
}
