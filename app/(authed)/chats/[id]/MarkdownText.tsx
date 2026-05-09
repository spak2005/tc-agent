"use client";

import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeSanitize from "rehype-sanitize";

interface Props {
  text: string;
}

/**
 * Sanitised markdown renderer for assistant message bodies.
 *
 * Pipeline:
 *   - remark-gfm: GitHub-flavoured markdown (tables, task lists,
 *     strikethrough, autolinks). Real-estate agents paste these
 *     into emails verbatim.
 *   - rehype-sanitize with the default schema: drops <script>,
 *     event handlers, javascript: URLs, and other HTML attack
 *     vectors. The default schema is GitHub's; it permits the
 *     formatting we want and nothing else.
 *
 * Tailwind utility classes apply per-element styling because
 * @tailwindcss/typography isn't installed; this keeps the
 * dependency footprint smaller and gives us tight control over
 * spacing inside chat bubbles.
 *
 * Used only for assistant text. User bubbles render verbatim
 * because users almost never type markdown intentionally and the
 * extra parser work is wasted.
 */
export function MarkdownText({ text }: Props) {
  return (
    <div className="prose-chat space-y-2">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeSanitize]}
        components={{
          p: ({ children }) => (
            <p className="text-sm leading-relaxed">{children}</p>
          ),
          ul: ({ children }) => (
            <ul className="ml-5 list-disc text-sm leading-relaxed">{children}</ul>
          ),
          ol: ({ children }) => (
            <ol className="ml-5 list-decimal text-sm leading-relaxed">{children}</ol>
          ),
          li: ({ children }) => <li className="my-0.5">{children}</li>,
          a: ({ href, children }) => (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="text-blue-600 underline underline-offset-2 hover:text-blue-700 dark:text-blue-400 dark:hover:text-blue-300"
            >
              {children}
            </a>
          ),
          code: ({ children, className }) => {
            const isBlock = className && className.startsWith("language-");
            if (isBlock) {
              return (
                <code className="block whitespace-pre overflow-x-auto rounded-md bg-zinc-900 px-3 py-2 font-mono text-xs text-zinc-50 dark:bg-zinc-950">
                  {children}
                </code>
              );
            }
            return (
              <code className="rounded bg-zinc-100 px-1 py-0.5 font-mono text-xs text-zinc-900 dark:bg-zinc-800 dark:text-zinc-50">
                {children}
              </code>
            );
          },
          pre: ({ children }) => (
            <pre className="overflow-x-auto rounded-md bg-zinc-900 p-3 text-xs text-zinc-50 dark:bg-zinc-950">
              {children}
            </pre>
          ),
          h1: ({ children }) => (
            <h1 className="text-base font-semibold tracking-tight">{children}</h1>
          ),
          h2: ({ children }) => (
            <h2 className="text-sm font-semibold tracking-tight">{children}</h2>
          ),
          h3: ({ children }) => (
            <h3 className="text-sm font-semibold tracking-tight">{children}</h3>
          ),
          hr: () => (
            <hr className="border-black/10 dark:border-white/10" />
          ),
          blockquote: ({ children }) => (
            <blockquote className="border-l-2 border-zinc-300 pl-3 text-sm italic text-zinc-700 dark:border-zinc-700 dark:text-zinc-300">
              {children}
            </blockquote>
          ),
          table: ({ children }) => (
            <div className="overflow-x-auto">
              <table className="text-xs">{children}</table>
            </div>
          ),
          th: ({ children }) => (
            <th className="border border-black/10 px-2 py-1 text-left font-semibold dark:border-white/10">
              {children}
            </th>
          ),
          td: ({ children }) => (
            <td className="border border-black/10 px-2 py-1 dark:border-white/10">
              {children}
            </td>
          ),
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}
