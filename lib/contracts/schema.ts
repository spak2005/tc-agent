import { z } from "zod";

/**
 * Zod schema for fields extracted from a Texas TREC 1-4 Family Resale
 * Contract (TREC form 20-18 as of writing). This schema is the single
 * source of truth for:
 *   - what the LLM extracts (passed to generateObject in lib/contracts/extract.ts)
 *   - the shape of contracts.extracted_json (Postgres jsonb)
 *   - the data the UI panel renders (app/(authed)/contracts/[id])
 *
 * Design rules:
 *
 *   1. Every leaf value is .nullable(). Real signed contracts routinely
 *      have blank lines, illegible handwriting, and "see addendum"
 *      placeholders. We always want some structured output back; the
 *      caller can decide what to do with nulls.
 *
 *   2. Section objects themselves are required (not .optional()) so the
 *      model returns a predictable, complete top-level shape. This is
 *      friendlier to Anthropic's structured-output mode and makes the
 *      panel renderer simpler (no `?.foo?.bar?.baz` chains).
 *
 *   3. Dates are ISO 8601 calendar dates (YYYY-MM-DD), nullable. We
 *      don't enforce the format with .regex() because the model's date
 *      parsing is generally good enough and we'd rather get a slightly
 *      malformed date than null. Validation/normalisation can come in
 *      a later slice if needed.
 *
 *   4. Money is `number` USD (no cents-as-integer trickery). Price
 *      precision in residential resales is dollars, not pennies.
 *
 *   5. Free-text fields like specialProvisions stay verbatim — we do
 *      NOT ask the model to summarise. The agent in Slice 4 will need
 *      the literal text when drafting communications.
 */

const partySchema = z.object({
  /** Full legal name as it appears on the signature line. */
  name: z.string().nullable(),
});

const partyArray = z.array(partySchema);

const partiesSchema = z.object({
  buyers: partyArray,
  sellers: partyArray,
});

const propertySchema = z.object({
  streetAddress: z.string().nullable(),
  city: z.string().nullable(),
  county: z.string().nullable(),
  state: z.string().nullable(),
  zip: z.string().nullable(),
  /** "Lot 4, Block 2 of XYZ Subdivision …" verbatim from para 2A. */
  legalDescription: z.string().nullable(),
});

const salesPriceSchema = z.object({
  /** Para 3A — cash portion paid by buyer at closing. USD. */
  cashPortion: z.number().nullable(),
  /** Para 3B — sum of all financing. USD. */
  financingPortion: z.number().nullable(),
  /** Para 3C — sum of A and B. USD. */
  totalSalesPrice: z.number().nullable(),
});

const earnestMoneySchema = z.object({
  amount: z.number().nullable(),
  /** Title company / escrow agent named in para 5. */
  escrowAgentName: z.string().nullable(),
  escrowAgentAddress: z.string().nullable(),
  /** Some contracts split into initial + additional EM. Capture the
   *  additional amount + deadline if present in para 5. */
  additionalAmount: z.number().nullable(),
  additionalDueDate: z.string().nullable(),
});

const titlePolicySchema = z.object({
  /** Para 6A — title company furnishing the policy. */
  issuingCompany: z.string().nullable(),
  /** Para 6A — buyer | seller (occasionally split). */
  paidBy: z.enum(["buyer", "seller", "split"]).nullable(),
});

const surveySchema = z.object({
  /** Para 6C — "existing" (seller's existing survey) | "new" (buyer
   *  obtains new). Capture verbatim phrasing if neither fits. */
  type: z.enum(["existing", "new"]).nullable(),
  /** Para 6C — buyer | seller (or split, occasionally). */
  paidBy: z.enum(["buyer", "seller", "split"]).nullable(),
  /** Number of days after the effective date by which the survey
   *  must be furnished. */
  deadlineDays: z.number().int().nullable(),
});

const financingSchema = z.object({
  /** Loan type. cash = no financing (Third Party Financing Addendum
   *  not attached). other = anything not in the common set. */
  loanType: z.enum([
    "cash",
    "conventional",
    "fha",
    "va",
    "usda",
    "other",
  ]).nullable(),
  /** Days the buyer has to obtain financing approval, per the Third
   *  Party Financing Addendum. */
  contingencyDays: z.number().int().nullable(),
});

const optionPeriodSchema = z.object({
  /** Para 23 — option fee paid for unrestricted right to terminate. */
  optionFee: z.number().nullable(),
  /** Para 23 — option period length in days. */
  optionPeriodDays: z.number().int().nullable(),
  /** Calculated or stated last day to exercise the option. */
  optionDeadlineDate: z.string().nullable(),
});

const possessionSchema = z.object({
  /** Para 10 — "at closing and funding" or "according to a temporary
   *  residential lease" (i.e., after closing). */
  type: z.enum(["at_closing", "after_closing"]).nullable(),
  /** If after_closing per a temp lease, number of days seller may
   *  remain in possession. */
  daysAfterClosing: z.number().int().nullable(),
});

const brokerSchema = z.object({
  /** Brokerage firm name. */
  firm: z.string().nullable(),
  /** Brokerage license number (if separate from agent license). */
  firmLicense: z.string().nullable(),
  /** Individual licensed agent name. */
  agentName: z.string().nullable(),
  /** Individual agent license number. */
  agentLicense: z.string().nullable(),
  agentEmail: z.string().nullable(),
  agentPhone: z.string().nullable(),
});

const attorneySchema = z.object({
  /** Para 21 attorney info — buyer's attorney, if any. */
  buyerAttorney: z.string().nullable(),
  /** Para 21 attorney info — seller's attorney, if any. */
  sellerAttorney: z.string().nullable(),
});

/**
 * Top-level shape produced by lib/contracts/extract.ts and stored in
 * contracts.extracted_json on success.
 *
 * On extraction failure, contracts.extracted_json holds an unrelated
 * `{ "_error": string, "_failed_at": string }` shape instead — the
 * UI checks for `"_error" in extracted_json` before parsing.
 */
export const trecContractSchema = z.object({
  parties: partiesSchema,
  property: propertySchema,
  salesPrice: salesPriceSchema,
  earnestMoney: earnestMoneySchema,
  titlePolicy: titlePolicySchema,
  survey: surveySchema,
  financing: financingSchema,
  optionPeriod: optionPeriodSchema,
  /** Para 9 — agreed closing date (YYYY-MM-DD). */
  closingDate: z.string().nullable(),
  possession: possessionSchema,
  /** Para 11 — verbatim free-text. May be empty string, null, or
   *  contain handwritten notes that bleed in via OCR. */
  specialProvisions: z.string().nullable(),
  attorneys: attorneySchema,
  /** Listing side — represents the seller. */
  listingBroker: brokerSchema,
  /** Other side — represents the buyer (a.k.a. cooperating broker). */
  otherBroker: brokerSchema,
});

export type TrecContract = z.infer<typeof trecContractSchema>;

/**
 * Sentinel shape stored in contracts.extracted_json when extraction
 * fails (Anthropic API error, schema validation failure, network
 * error, etc.). Lets the UI distinguish "not yet extracted" (NULL)
 * from "extraction blew up, show retry" (this shape) without a new
 * column on contracts.
 */
export const extractionErrorSchema = z.object({
  _error: z.string(),
  _failed_at: z.string(),
});

export type ExtractionError = z.infer<typeof extractionErrorSchema>;

/**
 * Narrow `extracted_json` (read raw from Postgres jsonb) to one of the
 * three states the UI cares about. Pure function, no I/O.
 */
export type ExtractionState =
  | { kind: "pending" }
  | { kind: "failed"; error: string; failedAt: string }
  | { kind: "ready"; data: TrecContract };

export function classifyExtraction(extractedJson: unknown): ExtractionState {
  if (extractedJson === null || extractedJson === undefined) {
    return { kind: "pending" };
  }
  const errored = extractionErrorSchema.safeParse(extractedJson);
  if (errored.success) {
    return {
      kind: "failed",
      error: errored.data._error,
      failedAt: errored.data._failed_at,
    };
  }
  const ready = trecContractSchema.safeParse(extractedJson);
  if (ready.success) {
    return { kind: "ready", data: ready.data };
  }
  // The row has *something* in extracted_json but it doesn't match
  // either known shape. Treat as failure so the UI shows retry rather
  // than crashing on bad data.
  return {
    kind: "failed",
    error:
      "Stored extraction does not match the current schema. " +
      "This usually means the schema changed since the contract " +
      "was uploaded. Re-extract to refresh.",
    failedAt: new Date().toISOString(),
  };
}
