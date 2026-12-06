import { LawRegistry } from "./law-registry.js";
import { searchLaws } from "./egov-client.js";
import type { EgovLawEntry, EgovLawSearchResponse, ResolvedLaw } from "./types.js";

const registry = new LawRegistry();

function titleOf(law: EgovLawEntry): string {
  return (
    law.revision_info?.law_title ?? law.current_revision_info?.law_title ?? ""
  );
}

function abbrevsOf(law: EgovLawEntry): string[] {
  const raw =
    law.revision_info?.abbrev ?? law.current_revision_info?.abbrev ?? "";
  return raw
    .split(/[,，、]/)
    .map((a) => a.trim())
    .filter(Boolean);
}

function isRepealed(law: EgovLawEntry): boolean {
  const status = law.revision_info?.repeal_status ?? "";
  return status !== "" && status.toLowerCase() !== "none";
}

/**
 * Split "base（paren）" at the parenthesis that closes the name, so a nested
 * parenthesis stays inside (試験法（試験（特例）） -> 試験法, 試験（特例）).
 */
function splitLabel(name: string): [string, string] | null {
  if (!/[）)]$/.test(name)) return null;
  let depth = 0;
  for (let i = name.length - 1; i >= 0; i--) {
    if ("）)".includes(name[i])) depth++;
    else if ("（(".includes(name[i]) && --depth === 0) {
      const base = name.slice(0, i).trim();
      const paren = name.slice(i + 1, -1).trim();
      return base && paren ? [base, paren] : null;
    }
  }
  return null;
}

const KANJI_DIGIT: Record<string, number> = {
  〇: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9,
};

/** A kanji numeral in standard form (二百一, 千九百), or null for any other spelling. */
function strictKanjiNumber(s: string): number | null {
  const m = s.match(
    /^(?:([二三四五六七八九])?千)?(?:([二三四五六七八九])?百)?(?:([二三四五六七八九])?十)?([一二三四五六七八九])?$/,
  );
  if (!m || s === "") return null;
  const unit = (d: string | undefined, has: boolean) =>
    has ? (d ? KANJI_DIGIT[d] : 1) : 0;
  return (
    unit(m[1], s.includes("千")) * 1000 +
    unit(m[2], s.includes("百")) * 100 +
    unit(m[3], s.includes("十")) * 10 +
    (m[4] ? KANJI_DIGIT[m[4]] : 0)
  );
}

/** A law number with every numeral in arabic digits, or null if a numeral is malformed. */
function canonicalLawNum(s: string): string | null {
  const t = s.normalize("NFKC").replace(/\s/g, "").replace(/(明治|大正|昭和|平成|令和)元年/g, (_, era) => `${era}1年`);
  // A numeral mixing kanji and digits (二0一, 二 5) is not a law number; 元年 is read only after an era name
  if (/[〇一二三四五六七八九十百千][0-9]|[0-9][〇一二三四五六七八九十百千]/.test(t)) {
    return null;
  }
  let ok = true;
  const out = t
    .replace(/[〇一二三四五六七八九十百千]+/g, (run) => {
      const n = strictKanjiNumber(run);
      if (n === null) ok = false;
      return String(n);
    })
    .replace(/\d+/g, (d) => String(Number(d)));
  return ok ? out : null;
}

function sameLawNum(a: string, b: string): boolean {
  const ca = canonicalLawNum(a);
  return ca !== null && ca === canonicalLawNum(b);
}

/**
 * Pick the law that the hits of one tier name. The first tier with any hit
 * decides: it returns its one law, or null when it names several. A law in force
 * wins over repealed laws; a repealed law is returned only when it is the only
 * law named. Several entries with one law_id are one law.
 */
function decide(hits: EgovLawEntry[]): EgovLawEntry | null {
  const inForce = hits.filter((law) => !isRepealed(law));
  const pool = inForce.length > 0 ? inForce : hits;
  const ids = new Set(pool.map((law) => law.law_info.law_id));
  return ids.size === 1 ? pool[0] : null;
}

const isComplete = (r: EgovLawSearchResponse) => r.laws.length >= r.total_count;

/**
 * Resolve a law name to a law_id via e-Gov API search.
 *
 * Accepts a title, a registry or e-Gov abbreviation, "title（law number）",
 * and the registry lines that search_law prints, "title（abbreviations） [group]"
 * exactly as printed. Only an exact title, abbreviation or law number is
 * accepted; a law whose title merely contains the name is never substituted.
 * A search whose page does not hold every result decides nothing.
 * At most two e-Gov searches.
 *
 * Returns null if the law cannot be found.
 */
export async function resolveLawId(
  lawName: string,
): Promise<ResolvedLaw | null> {
  // A line copied from a list may keep its bullet: "- 民法（民法） [契約・民事]"
  const line = lawName.trimStart().replace(/^[-*•・]\s*/, "");
  // search_law prints one space before the group and nothing after it
  const groupMatch = line.match(/^(.+?) \[([^\]]+)\]$/);
  const name = groupMatch ? groupMatch[1] : line.trim();
  if (!name) return null;
  // A [group] in any other spacing is not the printed line
  if (!groupMatch && /\[[^\]]*\]$/.test(name)) return null;

  const label = splitLabel(name);
  const base = label ? label[0] : name;
  const paren = label ? label[1] : "";
  const alias = registry.findByName(name) ?? (label ? registry.findByName(base) : undefined);
  // The name is a registry name, or a registry name with registry abbreviations
  // in the parenthesis: it names the registry law, not a law that only shares the string
  const registryName =
    !!alias &&
    (!label ||
      alias.title === name ||
      alias.abbrev.includes(name) ||
      paren.split("、").every((p) => alias.abbrev.includes(p.trim())));

  if (groupMatch) {
    // Only the line search_law prints for a registry entry
    const printed = alias
      ? alias.abbrev.length > 0
        ? `${alias.title}（${alias.abbrev.join("、")}）`
        : alias.title
      : null;
    if (!alias || name !== printed || groupMatch[2] !== alias.group) {
      return null;
    }
  }

  try {
    // Tier 1: the whole name is a title or, unless it is a registry name, an abbreviation.
    // A registry title and the line search_law prints are searched once, in tier 2.
    if (alias?.title !== name && !groupMatch) {
      const whole = await searchLaws(name);
      if (isComplete(whole)) {
        const byTitle = whole.laws.filter((law) => titleOf(law) === name);
        if (byTitle.length > 0) return toResolved(decide(byTitle), false);
        if (!registryName) {
          const byAbbrev = whole.laws.filter((law) => abbrevsOf(law).includes(name));
          if (byAbbrev.length > 0) return toResolved(decide(byAbbrev), false);
        }
        if (!label && !alias) return null;
      } else if (!registryName) {
        return null;
      }
      // shortcut: a registry name whose search overflows one page (措置法) goes to the
      // registry law; a law titled exactly that name beyond the page is not checked
    }

    // Tier 2: the registry title, or the base of a label, with its parenthesis checked
    const searchName = alias?.title ?? base;
    const result = await searchLaws(searchName);
    if (!isComplete(result)) return null;

    // A registry label was checked against the registry above
    const checkParen = !!label && !registryName;
    const parenFits = (law: EgovLawEntry) => {
      if (paren === titleOf(law)) return false;
      const known = new Set([
        ...abbrevsOf(law),
        ...(registry.findByName(titleOf(law))?.abbrev ?? []),
      ]);
      return paren.split("、").every((p) => p.trim() !== titleOf(law) && known.has(p.trim()));
    };
    // The laws a tier names whose parenthesis fits. A law number names its law, repealed
    // or not, before any abbreviation that happens to spell a law number
    const fitting = (hits: EgovLawEntry[]) => {
      if (!checkParen) return hits;
      const byNum = hits.filter((law) => sameLawNum(paren, law.law_info.law_num));
      return byNum.length > 0 ? byNum : hits.filter(parenFits);
    };

    const byTitle = fitting(result.laws.filter((law) => titleOf(law) === searchName));
    if (byTitle.length > 0) return toResolved(decide(byTitle), !!alias);
    if (alias) return null; // a registry title must match a title exactly

    // Tier 3: the base of a label is an e-Gov abbreviation
    const byAbbrev = fitting(result.laws.filter((law) => abbrevsOf(law).includes(searchName)));
    return byAbbrev.length > 0 ? toResolved(decide(byAbbrev), false) : null;
  } catch {
    return null;
  }
}

function toResolved(law: EgovLawEntry | null, fromAlias: boolean): ResolvedLaw | null {
  if (!law) return null;
  return {
    law_id: law.law_info.law_id,
    title: titleOf(law),
    law_num: law.law_info.law_num,
    source: fromAlias ? "alias" : "egov_search",
  };
}
