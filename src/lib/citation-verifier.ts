import { getLawData } from "./egov-client.js";
import { parseArticle } from "./egov-parser.js";
import { formatArticleRef } from "./errors.js";
import { resolveLawId } from "./law-resolver.js";
import type { CitationVerification } from "./types.js";

const MAX_PREVIEW_LENGTH = 200;
const NUMERALS = "[0-9０-９〇零一二三四五六七八九十百千万億兆壱弐参拾萬]+";
const INTEGER = `${NUMERALS}(?:[,，]${NUMERALS})*`;
const MAGNITUDE = `(?:${INTEGER}(?:[.．・点]${NUMERALS})?|[.．]${NUMERALS})`;
const SIGNED_NUMBER = `(?:[+＋−－±-]\\s*)?${MAGNITUDE}`;
const FRACTION = `\\s*(?:[/／]|分\\s*の)\\s*${SIGNED_NUMBER}`;
const CITATION_TOKEN = new RegExp(
  `(${SIGNED_NUMBER}(?:${FRACTION})?)|[^\\s、。，．・（）()「」『』【】]`,
  "gu",
);

// Read whole numbers before discarding layout. Other visible characters each
// form one token, so a quotation can start or end anywhere in ordinary prose.
function tokenize(text: string): string[] {
  const tokens: string[] = [];
  let previousWasNumber = false;
  for (const [value, number] of text.matchAll(CITATION_TOKEN)) {
    if (number) {
      // Keep adjacent numbers legible when normalizeText joins the tokens.
      if (previousWasNumber) tokens.push(" ");
      const normalized = number.normalize("NFKC")
        .replace(/\s+/g, "")
        .replace(/−/g, "-")
        .replace(/[・点]/g, ".");
      tokens.push(normalized);
    } else {
      tokens.push(value);
    }
    previousWasNumber = Boolean(number);
  }
  return tokens;
}

/**
 * Normalize text for comparison: collapse whitespace, remove formatting artifacts.
 */
export function normalizeText(text: string): string {
  return tokenize(text).join("");
}

/**
 * Calculate match score between claimed text and actual text.
 * Returns a value between 0.0 and 1.0.
 */
export function calculateMatchScore(claimed: string, actual: string): number {
  const claim = tokenize(claimed);
  const source = tokenize(actual);

  if (claim.length === 0 || source.length === 0) {
    return 0;
  }

  if (containsTokens(source, claim)) return 1;
  if (containsTokens(claim, source)) return source.length / claim.length;
  return longestCommonTokenRun(claim, source) / Math.max(claim.length, source.length);
}

function containsTokens(source: string[], claim: string[]): boolean {
  const lastStart = source.length - claim.length;
  for (
    let start = source.indexOf(claim[0]);
    start !== -1 && start <= lastStart;
    start = source.indexOf(claim[0], start + 1)
  ) {
    if (claim.every((token, offset) => source[start + offset] === token)) return true;
  }
  return false;
}

/**
 * Find the length of the longest run of matching tokens.
 * Uses a space-optimized DP approach.
 */
function longestCommonTokenRun(a: string[], b: string[]): number {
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
