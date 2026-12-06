import { getLawData } from "./egov-client.js";
import { parseArticle } from "./egov-parser.js";
import { formatArticleRef } from "./errors.js";
import { resolveLawId } from "./law-resolver.js";
import type { CitationVerification } from "./types.js";

const MAX_PREVIEW_LENGTH = 200;

/**
 * Normalize text for comparison: collapse whitespace, remove formatting artifacts.
 */
export function normalizeText(text: string): string {
  return normalizeWithMap(text).norm;
}

// Characters that normalizeText drops
const DROPPED = /[\s、。，．・（）()「」『』【】]/;

/** normalizeText, plus the index in `text` of each kept character. */
function normalizeWithMap(text: string): { norm: string; map: number[] } {
  let norm = "";
  const map: number[] = [];
  for (let i = 0; i < text.length; i++) {
    if (DROPPED.test(text[i])) continue;
    norm += text[i];
    map.push(i);
  }
  return { norm, map };
}

const NUMERAL = /[0-9０-９〇零一二三四五六七八九十百千万億兆]/;
const ARABIC = /[0-9０-９]/;
const isNumeral = (c: string | undefined) => c !== undefined && NUMERAL.test(c);
const isArabic = (c: string | undefined) => c !== undefined && ARABIC.test(c);

/** A comma inside 1,500 or １，０００，０００: a 1-3 digit head and 3-digit groups. */
function isThousandsComma(s: string, i: number): boolean {
  if (!/[，,]/.test(s[i] ?? "")) return false;
  let a = i;
  while (a > 0 && /[0-9０-９,，]/.test(s[a - 1])) a--;
  let b = i + 1;
  while (b < s.length && /[0-9０-９,，]/.test(s[b])) b++;
  return /^[0-9０-９]{1,3}(?:[,，][0-9０-９]{3})+$/.test(s.slice(a, b));
}

/** A decimal point between two arabic digits (1.5, １．５). */
const isDecimalPoint = (s: string, i: number) =>
  /[.．]/.test(s[i] ?? "") && isArabic(s[i - 1]) && isArabic(s[i + 1]);

/** Whether s[i] continues the number that ends at s[i - 1], or s[i - 1] the one at s[i]. */
const joinsNumber = (s: string, i: number) =>
  isNumeral(s[i]) || isThousandsComma(s, i) || isDecimalPoint(s, i);

/**
 * Whether the claim, found at this occurrence of the normalized law text, keeps
 * every number whole: it neither starts nor ends inside a number, and it does not
 * join two numbers the law separates. Whitespace and marks other than a thousands
 * comma or a decimal point separate numbers (一　百万円 is 一 and 百万円).
 */
function keepsNumbers(
  actual: string,
  aMap: number[],
  at: number,
  cMap: number[],
  len: number,
): boolean {
  for (let k = 1; k < len; k++) {
    const from = aMap[at + k - 1] + 1;
    const to = aMap[at + k];
    if (from === to || !isNumeral(actual[from - 1]) || !isNumeral(actual[to])) continue;
    if (to - from === 1 && isThousandsComma(actual, from)) continue;
    // The law separates two numbers here: the claim must too
    if (cMap[k - 1] + 1 === cMap[k]) return false;
  }
  const start = aMap[at];
  const end = aMap[at + len - 1] + 1;
  if (isDecimalPoint(actual, start) || isDecimalPoint(actual, end - 1)) return false;
  if (isNumeral(actual[start]) && joinsNumber(actual, start - 1)) return false;
  if (isNumeral(actual[end - 1]) && joinsNumber(actual, end)) return false;
  return true;
}

/**
 * Calculate match score between claimed text and actual text.
 * Returns a value between 0.0 and 1.0.
 */
export function calculateMatchScore(claimed: string, actual: string): number {
  const { norm: normClaimed, map: cMap } = normalizeWithMap(claimed);
  const { norm: normActual, map: aMap } = normalizeWithMap(actual);

  if (normClaimed.length === 0 || normActual.length === 0) {
    return 0;
  }

  // Claimed text is contained in actual text and keeps every number whole
  let found = false;
  for (
    let at = normActual.indexOf(normClaimed);
    at !== -1;
    at = normActual.indexOf(normClaimed, at + 1)
  ) {
    if (keepsNumbers(actual, aMap, at, cMap, normClaimed.length)) return 1.0;
    found = true;
  }

  // Claimed text contains the actual text plus extra content: the extra is not in the law
  if (!found && normClaimed.includes(normActual)) {
    return normActual.length / normClaimed.length;
  }

  // Calculate longest common substring ratio
  const lcsLength = longestCommonSubstringLength(normClaimed, normActual);
  const maxLen = Math.max(normClaimed.length, normActual.length);
  const ratio = lcsLength / maxLen;

  // Contained only by changing a number: never a full match
  return found ? Math.min(ratio, (normClaimed.length - 1) / normClaimed.length) : ratio;
}

/**
 * Find the length of the longest common substring.
 * Uses a space-optimized DP approach.
 */
function longestCommonSubstringLength(a: string, b: string): number {
  // Limit input size to avoid excessive memory usage
  const maxLen = 500;
  const sa = a.length > maxLen ? a.slice(0, maxLen) : a;
  const sb = b.length > maxLen ? b.slice(0, maxLen) : b;

  let maxFound = 0;
  const prev = new Uint16Array(sb.length + 1);
  const curr = new Uint16Array(sb.length + 1);

  for (let i = 1; i <= sa.length; i++) {
    for (let j = 1; j <= sb.length; j++) {
      if (sa[i - 1] === sb[j - 1]) {
        curr[j] = prev[j - 1] + 1;
        if (curr[j] > maxFound) {
          maxFound = curr[j];
        }
      } else {
        curr[j] = 0;
      }
    }
    prev.set(curr);
    curr.fill(0);
  }

  return maxFound;
}

/**
 * Truncate text for preview, adding ellipsis if needed.
 */
function truncate(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return text.slice(0, maxLen) + "…";
}

/**
 * Verify a single citation against the actual law text.
 */
export async function verifyCitation(
  lawName: string,
  articleNumber: string,
  claimedText?: string,
): Promise<CitationVerification> {
  try {
    const resolved = await resolveLawId(lawName);
    if (!resolved) {
      return {
        law_name: lawName,
        article_number: articleNumber,
        status: "law_not_found",
        error_message: `法令「${lawName}」が見つかりませんでした。`,
      };
    }

    const lawData = await getLawData(resolved.law_id);
    const article = parseArticle(lawData.law_full_text, articleNumber);

    if (!article) {
      return {
        law_name: resolved.title,
        article_number: articleNumber,
        status: "article_not_found",
        error_message: `${resolved.title}に${formatArticleRef(articleNumber)}が見つかりませんでした。`,
      };
    }

    // If no claimed text, just verify existence
    if (!claimedText || claimedText.trim() === "") {
      return {
        law_name: resolved.title,
        article_number: articleNumber,
        status: "verified",
        actual_text: truncate(article.text, MAX_PREVIEW_LENGTH),
      };
    }

    // Compare claimed text against actual text
    const score = calculateMatchScore(claimedText, article.text);

    if (score === 1) {
      return {
        law_name: resolved.title,
        article_number: articleNumber,
        status: "verified",
        match_score: score,
        actual_text: truncate(article.text, MAX_PREVIEW_LENGTH),
      };
    }

    return {
      law_name: resolved.title,
      article_number: articleNumber,
      status: "mismatch",
      match_score: Math.min(0.99, Math.round(score * 100) / 100),
      actual_text: truncate(article.text, MAX_PREVIEW_LENGTH),
      mismatch_detail:
        score < 0.3
          ? "主張されたテキストと実際の条文に大きな相違があります。"
          : "主張されたテキストと実際の条文に部分的な相違があります。",
    };
  } catch (error) {
    return {
      law_name: lawName,
      article_number: articleNumber,
      status: "error",
      error_message: error instanceof Error ? error.message : String(error),
    };
  }
}
