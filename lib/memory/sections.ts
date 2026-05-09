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
