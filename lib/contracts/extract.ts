import { anthropic } from "@ai-sdk/anthropic";
import { generateObject } from "ai";
import { trecContractSchema, type TrecContract } from "./schema";

/**
 * Claude model ID for one-shot TREC 1-4 extraction. Sonnet 4.5 reads PDFs
 * natively via the document content block — no separate OCR / pdf-parse
 * pipeline. Per the project brief Anthropic's document content limits are
 * 32 MB encoded and 100 pages; a typical TREC 1-4 weighs in around 10
 * pages so we have plenty of headroom.
 */
const EXTRACTION_MODEL = "claude-sonnet-4-5";

/**
 * Soft cap for the call. Vercel Hobby's hard ceiling is 60 s, so we
 * abort a few seconds early to leave time for the Postgres write and a
 * meaningful 5xx response. If we ever start hitting this in practice
 * the migration path is `streamObject` (keeps the connection alive) or
 * the latest Anthropic long-running API.
 */
const EXTRACTION_TIMEOUT_MS = 55_000;

/**
 * System prompt is intentionally short. The Zod schema does the
 * structural work; the model just needs to know:
 *   - what document this is,
 *   - to stick to what's on the page (no inventing missing fields),
 *   - to use null rather than guessing.
 */
const SYSTEM_PROMPT = [
  "You are extracting structured fields from a signed Texas TREC 1-4",
  "Family Resale Contract (TREC form 20-18).",
  "",
  "Rules:",
  "- Only return values that are explicitly present on the page.",
  "  Do NOT infer, calculate, or fill in 'reasonable' values.",
  "- If a field is blank, illegible, crossed out, says 'N/A', or is",
  "  otherwise missing, return null for that field.",
  "- Money values are USD as a number (e.g. 425000 for $425,000).",
  "  Do not include currency symbols, commas, or units.",
  "- Dates are ISO 8601 calendar dates (YYYY-MM-DD).",
  "- Names of parties are returned exactly as written on the contract,",
  "  preserving capitalisation and middle initials.",
  "- For free-text fields like specialProvisions, return the verbatim",
  "  language from the contract, including any handwritten amendments.",
  "  Do NOT summarise or paraphrase.",
].join("\n");

const USER_INSTRUCTION =
  "Extract the contract fields per the schema. Return null for any " +
  "field that is not present, illegible, or unclear in the attached PDF.";

/**
 * Result type for extractContract — discriminated union so callers
 * (the API route) can branch cleanly between persisting a real object
 * vs. persisting a {_error, _failed_at} sentinel into extracted_json.
 */
export type ExtractionResult =
  | { ok: true; data: TrecContract }
  | { ok: false; error: string };

/**
 * One-shot TREC 1-4 extraction. Caller passes raw PDF bytes (already
 * fetched from Supabase Storage); we hand the bytes to Claude as a
 * file content part and ask for an object matching trecContractSchema.
 *
 * NEVER throws — even on Anthropic errors, network errors, schema
 * validation failures, or timeouts. The route handler stores the
 * result verbatim in contracts.extracted_json and the page UI uses
 * classifyExtraction() to decide what to render.
 *
 * Note on the deprecation warning: AI SDK 6 marks generateObject as
 * @deprecated in favour of `generateText({ output: ... })`. The
 * project brief specifies generateObject and it still functions; we
 * accept the deprecation for V1's lifetime. Migration is mechanical
 * if it's ever removed.
 */
export async function extractContract(
  pdfBytes: Uint8Array,
): Promise<ExtractionResult> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), EXTRACTION_TIMEOUT_MS);

  try {
    const { object } = await generateObject({
      model: anthropic(EXTRACTION_MODEL),
      schema: trecContractSchema,
      schemaName: "TrecOneToFourFamilyResaleContract",
      schemaDescription:
        "Structured fields extracted from a Texas TREC 1-4 Family Resale Contract.",
      system: SYSTEM_PROMPT,
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: USER_INSTRUCTION },
            {
              type: "file",
              mediaType: "application/pdf",
              data: pdfBytes,
              filename: "contract.pdf",
            },
          ],
        },
      ],
      // Force the older tool-call structured-output path. Anthropic's
      // newer `output_config.format` API ("outputFormat", which the AI
      // SDK auto-selects for Sonnet 4.5) caps schemas at 16 union-typed
      // parameters. Our TrecContract schema makes every leaf nullable
      // by design (~44 unions), so it cannot compile under that mode.
      // `jsonTool` synthesises a single "json" tool with our schema as
      // its inputSchema — tool input schemas don't have the same union
      // ceiling and have supported complex shapes for years.
      providerOptions: {
        anthropic: { structuredOutputMode: "jsonTool" },
      },
      abortSignal: controller.signal,
      // generateObject defaults to 2 retries with exponential backoff,
      // which is fine for transient 5xx but doesn't help with the 60s
      // wall — keep the default.
    });

    return { ok: true, data: object };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[extractContract] failed:", message);
    return { ok: false, error: message };
  } finally {
    clearTimeout(timeout);
  }
}
