import { stripVTControlCharacters } from "node:util";

// ─── Regexes ──────────────────────────────────────────────────────────────────

// Unicode box-drawing block: U+2500–U+257F
const BOX_DRAWING_RE = /[\u2500-\u257F]/g;

// Spinner / progress characters (Braille + common spinner frames)
const SPINNER_RE = /[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏⠁⠂⠄⡀⢀⠠⠐⠈]/g;

// Lines that are purely decorative separators: 3+ of ─ ═ ━ - = ~ * #, spaces allowed between
const SEPARATOR_LINE_RE = /^\s*(?:[-=~*#─═━]\s*){3,}$/;

// Sentence-ending punctuation that signals a line should NOT be joined forward
const SENTENCE_END_RE = /[.?!:]$/;

// List-marker at the start of a line that should NOT be joined onto a previous line
const LIST_MARKER_RE = /^(\s*[-*>]|\s*\d+\.)\s/;

// Leading quote-bar / pipe border: optional indent, then a single vertical marker glyph —
// ASCII |, box-drawing │ (already gone by this point via BOX_DRAWING_RE, kept here so the
// class documents the whole family), or one of the Block Elements bars U+2580–U+259F
// (▏▎▍▌▋▊▉█▐) Claude emits for quote-style pastes — followed by whitespace or end of line.
// Requiring \s+/$ instead of \s* stops a run of block chars (e.g. a "████░░░░ 80%" progress
// bar) from being nibbled at the front: a real quote marker is always alone on its column,
// never glued to another bar char.
const LEADING_PIPE_RE = /^\s*[│|▀-▟](?:\s+|$)/;
const TRAILING_PIPE_RE = /[\s│|]+$/;

// Indented non-list line (signals a code block that should not be joined)
const INDENTED_LINE_RE = /^\s/;

// Fenced code block delimiter: ``` with optional language tag, up to 3 spaces of indent
// (CommonMark). No backticks after the opener, so inline code like ```npm i``` isn't a fence.
const FENCE_RE = /^ {0,3}```[^`]*$/;

// Matches rows with 2+ columns — single-column rows (| content |) are ambiguous with terminal
// borders and intentionally not matched. Unicode │ is stripped by BOX_DRAWING_RE before this
// check runs, so only ASCII | remains.
const TABLE_ROW_RE = /^\s*\|(?:[^|]*\|){2,}\s*$/;

// ─── Types ────────────────────────────────────────────────────────────────────

export type LineKind = "table-row" | "text";

export interface TaggedLine {
  content: string;
  kind: LineKind;
}

// ─── Internal helpers ─────────────────────────────────────────────────────────

function dedent(text: string): string {
  const lines = text.split("\n");
  let minIndent = Infinity;

  for (const line of lines) {
    if (line.trim().length === 0) {
      continue;
    }

    // Count of leading spaces; the line is non-blank, so a non-space char always exists.
    const indent = line.search(/[^ ]/);

    if (indent < minIndent) {
      minIndent = indent;
    }

    if (minIndent === 0) {
      break;
    }
  }

  if (!Number.isFinite(minIndent) || minIndent === 0) {
    return text;
  }

  return lines.map((l) => l.slice(minIndent)).join("\n");
}

/** Fence state after `line`: a ``` delimiter flips it, any other line leaves it as is. */
function toggleFence(line: string, inFence: boolean): boolean {
  return FENCE_RE.test(line) ? !inFence : inFence;
}

// ─── Pipeline steps ───────────────────────────────────────────────────────────

/** Strip ANSI/VT control sequences, box-drawing characters, and spinner glyphs. */
export function stripArtifacts(text: string): string {
  return stripVTControlCharacters(text).replace(BOX_DRAWING_RE, "").replace(SPINNER_RE, "");
}

/**
 * Remove the minimum shared indent from each paragraph independently. Blank lines inside a
 * fenced code block don't split it, so the whole block is dedented as one unit.
 */
export function dedentParagraphs(text: string): string {
  const paragraphs: string[] = [];
  let pending: string[] = [];
  let inFence = false;

  for (const chunk of text.split(/\n\n+/)) {
    pending.push(chunk);
    for (const line of chunk.split("\n")) inFence = toggleFence(line, inFence);
    if (!inFence) {
      paragraphs.push(pending.join("\n\n"));
      pending = [];
    }
  }

  if (pending.length > 0) paragraphs.push(pending.join("\n\n"));

  return paragraphs.map(dedent).join("\n\n");
}

/**
 * Classify each line as a table row or regular text, stripping pipe borders and dropping
 * pure separator lines. Fence delimiters and lines inside a fence pass through unchanged.
 * Must run after stripArtifacts so box-drawing │ chars are already gone and TABLE_ROW_RE
 * only needs to match ASCII |.
 */
export function classifyLines(lines: string[]): TaggedLine[] {
  const result: TaggedLine[] = [];
  let inFence = false;

  for (const rawLine of lines) {
    const wasInFence = inFence;
    inFence = toggleFence(rawLine, inFence);
    if (wasInFence || inFence) {
      result.push({ content: rawLine, kind: "text" });
      continue;
    }

    if (TABLE_ROW_RE.test(rawLine)) {
      result.push({ content: rawLine, kind: "table-row" });
      continue;
    }

    const stripped = rawLine.replace(LEADING_PIPE_RE, "").replace(TRAILING_PIPE_RE, "");

    if (SEPARATOR_LINE_RE.test(stripped)) {
      continue;
    }

    result.push({ content: stripped, kind: "text" });
  }

  return result;
}

/**
 * Rejoin lines that were soft-wrapped at a fixed column width. Respects sentence
 * boundaries, list markers, fenced code blocks, indented code, and table rows.
 */
export function joinWrappedLines(lines: TaggedLine[]): string[] {
  const result: string[] = [];
  // Copy so the input is not mutated when we promote merged content forward.
  const copy = lines.slice();
  let inFence = false;

  for (let i = 0; i < copy.length; i++) {
    const { content: current, kind } = copy[i];
    const next = copy[i + 1];

    const wasInFence = inFence;
    inFence = toggleFence(current, inFence);
    const isFenced = wasInFence || inFence;

    const isTableRow = kind === "table-row";
    const isNextTableRow = next?.kind === "table-row";
    const isNextEmpty = next === undefined || next.content === "";
    const isIndentedCode = !isFenced && INDENTED_LINE_RE.test(current) && !LIST_MARKER_RE.test(current);
    const isClauseEnd = SENTENCE_END_RE.test(current);
    const hasCliFlags = current.includes(" -- ");
    const isNextListItem = next !== undefined && LIST_MARKER_RE.test(next.content);
    const isNextFence = next !== undefined && FENCE_RE.test(next.content);

    const canJoin =
      current !== "" &&
      !isFenced &&
      !isIndentedCode &&
      !isTableRow &&
      !isClauseEnd &&
      !hasCliFlags &&
      !isNextEmpty &&
      !isNextTableRow &&
      !isNextListItem &&
      !isNextFence;

    if (canJoin && next !== undefined) {
      copy[i + 1] = {
        content: `${current} ${next.content.trimStart()}`,
        kind: next.kind,
      };
    } else {
      result.push(current);
    }
  }

  return result;
}

/**
 * Trim each line (only trailing whitespace inside a fence, so code keeps its indentation),
 * collapse 3+ consecutive blank lines to 2, and strip leading/trailing whitespace from the
 * full text.
 */
export function normalizeSpacing(text: string): string {
  let inFence = false;

  return text
    .split("\n")
    .map((line) => {
      const wasInFence = inFence;
      inFence = toggleFence(line, inFence);
      return wasInFence || inFence ? line.trimEnd() : line.trim();
    })
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// ─── Public API ───────────────────────────────────────────────────────────────

export function cleanText(input: string): string {
  if (!input.trim()) {
    return input;
  }

  const text = dedentParagraphs(stripArtifacts(input));
  const tagged = classifyLines(text.split("\n"));
  const joined = joinWrappedLines(tagged);
  return normalizeSpacing(joined.join("\n"));
}

export interface CleanResult {
  changed: boolean;
  cleaned: string;
  cleanedLineCount: number;
  original: string;
  originalLineCount: number;
  reductionPercent: number;
}

export function cleanWithStats(input: string): CleanResult {
  const cleaned = cleanText(input);
  const changed = cleaned !== input;
  const reductionPercent = input.length > 0 ? Math.round(((input.length - cleaned.length) / input.length) * 100) : 0;
  const originalLineCount = input.split("\n").length;
  const cleanedLineCount = cleaned.split("\n").length;

  return {
    changed,
    cleaned,
    cleanedLineCount,
    original: input,
    originalLineCount,
    reductionPercent,
  };
}
