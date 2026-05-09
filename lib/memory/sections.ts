/**
 * Section utilities for `users.memory_md` — the per-user markdown
 * scratchpad seeded with four top-level headers:
 *
 *   # Profile
 *   # Vendor preferences
 *   # Active deals
 *   # Recent activity
 *
 * The first three are agent-writable (Slice 4 will expose
 * update_memory). `# Recent activity` is server-only and the chat
 * checkpointing pipeline (Slice 3) appends Haiku-generated summaries
 * to it.
 *
 * We treat memory.md as plain text addressed by the *exact* `^# <name>$`
 * header line — readMemorySection grabs everything between that header
 * and the next top-level header (or end of file). All operations are
 * pure string transforms; no I/O happens here.
 */

/**
 * Build the regex that matches the start-of-line header for `name`.
 *
 * The `m` flag turns `^` and `$` into per-line anchors so we can find
 * a header anywhere in the body. We match exactly `# <name>` followed
 * by end-of-line — sub-headers like `## Foo` or `# Recent activity v2`
 * will not collide. The `name` is escaped because section names
 * could in principle contain regex metacharacters.
 */
function headerRegex(name: string): RegExp {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^# ${escaped}\\s*$`, "m");
}

/**
 * Read the body of the named section.
 *
 * Returns the text strictly between the matching `# <name>` header and
 * the next `# ` line (any top-level header) or end-of-file. Leading
 * and trailing whitespace are trimmed so callers can treat an empty
 * section as falsy.
 *
 * Returns null if the header isn't found. Callers can decide whether
 * the missing-header case is "skeleton drift" (call ensureMemorySkeleton)
 * or "section never existed" (silently no-op).
 */
export function readMemorySection(md: string, name: string): string | null {
  const startMatch = md.match(headerRegex(name));
  if (!startMatch || startMatch.index === undefined) {
    return null;
  }

  const headerEndIndex = startMatch.index + startMatch[0].length;
  const rest = md.slice(headerEndIndex);

  // Find the next top-level header to bound the body. We use a fresh
  // regex (not the cached `name` one) so we stop at any `# ` heading.
  const nextHeaderMatch = rest.match(/^# .+$/m);
  const body =
    nextHeaderMatch && nextHeaderMatch.index !== undefined
      ? rest.slice(0, nextHeaderMatch.index)
      : rest;

  return body.trim();
}

/**
 * Locate the byte range of a section's body inside the full markdown
 * string. Internal helper shared by replace + append. Returns null if
 * the section header isn't present.
 *
 * The range covers everything *between* the header (exclusive) and the
 * next top-level header (exclusive) — i.e., the writable region.
 * Headers themselves are left intact so the skeleton structure is
 * preserved on every edit.
 */
function locateSectionBody(
  md: string,
  name: string,
): { start: number; end: number } | null {
  const startMatch = md.match(headerRegex(name));
  if (!startMatch || startMatch.index === undefined) {
    return null;
  }
  const bodyStart = startMatch.index + startMatch[0].length;
  const rest = md.slice(bodyStart);
  const nextHeaderMatch = rest.match(/^# .+$/m);
  const bodyEnd =
    nextHeaderMatch && nextHeaderMatch.index !== undefined
      ? bodyStart + nextHeaderMatch.index
      : md.length;
  return { start: bodyStart, end: bodyEnd };
}

/**
 * Replace the body of the named section with `body`. Returns the new
 * markdown string; the original is untouched (pure function).
 *
 * If the section header isn't present, returns `md` unchanged. The
 * defensive ensureMemorySkeleton helper exists exactly for that case
 * — call it first to repair drift, then replace.
 *
 * The body is normalised to be surrounded by exactly one blank line
 * on each side so successive replaces don't accumulate or strip
 * whitespace. A truly empty body becomes `"\n\n"`, preserving the
 * skeleton's "header followed by blank line" shape.
 */
export function replaceMemorySection(
  md: string,
  name: string,
  body: string,
): string {
  const range = locateSectionBody(md, name);
  if (!range) return md;

  const trimmed = body.trim();
  const replacement = trimmed.length === 0 ? "\n\n" : `\n\n${trimmed}\n\n`;
  return md.slice(0, range.start) + replacement + md.slice(range.end);
}

/**
 * Append `block` to the end of the named section's body, separated
 * from any existing content by a blank line.
 *
 * Used by the chat checkpointing pipeline to push new Haiku-generated
 * summaries onto `# Recent activity` without disturbing prior entries.
 * Returns `md` unchanged if the section header is missing.
 */
export function appendToMemorySection(
  md: string,
  name: string,
  block: string,
): string {
  const existing = readMemorySection(md, name);
  if (existing === null) return md;

  const trimmedBlock = block.trim();
  if (trimmedBlock.length === 0) return md;

  const next =
    existing.length === 0 ? trimmedBlock : `${existing}\n\n${trimmedBlock}`;
  return replaceMemorySection(md, name, next);
}
