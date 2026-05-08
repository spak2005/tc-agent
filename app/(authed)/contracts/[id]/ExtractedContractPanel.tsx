import type { TrecContract } from "@/lib/contracts/schema";

/**
 * Read-only "Here's what I found" panel for a successfully extracted
 * TREC 1-4 contract. Pure layout: receives the parsed object,
 * renders sectioned cards. No client-side interactivity (the retry
 * button on failure lives in commit 14, in the contract page itself).
 *
 * Design notes:
 *   - Every value can be NULL by schema design. The Field component
 *     renders an em-dash for missing data and dims it so the eye
 *     glides past the gaps and focuses on what we did extract.
 *   - Dates are displayed as the raw YYYY-MM-DD from the model. We
 *     don't try to humanise them ("Mar 15, 2026") because Texas
 *     contracts care about exact dates and a date-format helper that
 *     accidentally drops a digit would be a real-world bug.
 *   - Money is locale-formatted with USD currency.
 *   - specialProvisions is rendered as a pre-wrapped <p> so line
 *     breaks and handwriting OCR oddities show up faithfully.
 */
export function ExtractedContractPanel({ data }: { data: TrecContract }) {
  return (
    <div className="space-y-6">
      <Section title="Parties">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Buyer(s)" value={partyList(data.parties.buyers)} />
          <Field label="Seller(s)" value={partyList(data.parties.sellers)} />
        </div>
      </Section>

      <Section title="Property">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Street address" value={data.property.streetAddress} />
          <Field label="City" value={data.property.city} />
          <Field label="County" value={data.property.county} />
          <Field
            label="State / ZIP"
            value={joinNonEmpty(
              [data.property.state, data.property.zip],
              " ",
            )}
          />
          <Field
            label="Legal description"
            value={data.property.legalDescription}
            spanFull
          />
        </div>
      </Section>

      <Section title="Sales price">
        <div className="grid gap-4 sm:grid-cols-3">
          <Field
            label="Cash portion"
            value={formatMoney(data.salesPrice.cashPortion)}
          />
          <Field
            label="Financing portion"
            value={formatMoney(data.salesPrice.financingPortion)}
          />
          <Field
            label="Total sales price"
            value={formatMoney(data.salesPrice.totalSalesPrice)}
          />
        </div>
      </Section>

      <Section title="Financing">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Loan type" value={titleCase(data.financing.loanType)} />
          <Field
            label="Financing contingency"
            value={formatDays(data.financing.contingencyDays)}
          />
        </div>
      </Section>

      <Section title="Earnest money">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Amount" value={formatMoney(data.earnestMoney.amount)} />
          <Field
            label="Additional EM"
            value={formatMoney(data.earnestMoney.additionalAmount)}
          />
          <Field
            label="Escrow agent"
            value={data.earnestMoney.escrowAgentName}
          />
          <Field
            label="Escrow agent address"
            value={data.earnestMoney.escrowAgentAddress}
          />
          <Field
            label="Additional EM due"
            value={data.earnestMoney.additionalDueDate}
          />
        </div>
      </Section>

      <Section title="Title policy & survey">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Title company"
            value={data.titlePolicy.issuingCompany}
          />
          <Field
            label="Title policy paid by"
            value={titleCase(data.titlePolicy.paidBy)}
          />
          <Field label="Survey type" value={titleCase(data.survey.type)} />
          <Field
            label="Survey paid by"
            value={titleCase(data.survey.paidBy)}
          />
          <Field
            label="Survey deadline"
            value={formatDays(data.survey.deadlineDays)}
          />
        </div>
      </Section>

      <Section title="Option period">
        <div className="grid gap-4 sm:grid-cols-3">
          <Field
            label="Option fee"
            value={formatMoney(data.optionPeriod.optionFee)}
          />
          <Field
            label="Option period"
            value={formatDays(data.optionPeriod.optionPeriodDays)}
          />
          <Field
            label="Option deadline"
            value={data.optionPeriod.optionDeadlineDate}
          />
        </div>
      </Section>

      <Section title="Closing & possession">
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Closing date" value={data.closingDate} />
          <Field
            label="Possession"
            value={formatPossessionType(data.possession.type)}
          />
          <Field
            label="Days after closing"
            value={formatDays(data.possession.daysAfterClosing)}
          />
        </div>
      </Section>

      <Section title="Brokers">
        <div className="grid gap-6 sm:grid-cols-2">
          <BrokerCard label="Listing broker" broker={data.listingBroker} />
          <BrokerCard label="Other broker" broker={data.otherBroker} />
        </div>
      </Section>

      <Section title="Attorneys">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Buyer's attorney"
            value={data.attorneys.buyerAttorney}
          />
          <Field
            label="Seller's attorney"
            value={data.attorneys.sellerAttorney}
          />
        </div>
      </Section>

      <Section title="Special provisions">
        {data.specialProvisions ? (
          <p className="whitespace-pre-wrap rounded-md bg-zinc-50 p-3 text-sm text-zinc-800 dark:bg-zinc-900 dark:text-zinc-200">
            {data.specialProvisions}
          </p>
        ) : (
          <Empty>No special provisions written into the contract.</Empty>
        )}
      </Section>
    </div>
  );
}

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-lg border border-black/10 bg-white p-5 dark:border-white/10 dark:bg-zinc-950">
      <h2 className="text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
        {title}
      </h2>
      <div className="mt-4">{children}</div>
    </section>
  );
}

function Field({
  label,
  value,
  spanFull,
}: {
  label: string;
  value: string | null | undefined;
  spanFull?: boolean;
}) {
  return (
    <div className={spanFull ? "sm:col-span-full" : undefined}>
      <p className="text-[11px] font-medium uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
        {label}
      </p>
      <p
        className={`mt-1 text-sm ${
          value
            ? "text-zinc-900 dark:text-zinc-50"
            : "text-zinc-400 dark:text-zinc-600"
        }`}
      >
        {value && value.length > 0 ? value : "—"}
      </p>
    </div>
  );
}

function BrokerCard({
  label,
  broker,
}: {
  label: string;
  broker: TrecContract["listingBroker"];
}) {
  return (
    <div>
      <p className="text-[11px] font-medium uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
        {label}
      </p>
      <div className="mt-1 space-y-0.5 text-sm">
        <p className="font-medium text-zinc-900 dark:text-zinc-50">
          {broker.firm ?? <Dim>Firm not extracted</Dim>}
        </p>
        <p className="text-zinc-700 dark:text-zinc-300">
          {broker.agentName ?? <Dim>Agent name not extracted</Dim>}
          {broker.agentLicense ? (
            <span className="ml-1 text-zinc-500 dark:text-zinc-500">
              (lic. {broker.agentLicense})
            </span>
          ) : null}
        </p>
        {(broker.agentEmail || broker.agentPhone) && (
          <p className="text-zinc-700 dark:text-zinc-300">
            {[broker.agentEmail, broker.agentPhone]
              .filter(Boolean)
              .join(" · ")}
          </p>
        )}
      </div>
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-sm text-zinc-400 dark:text-zinc-600">{children}</p>
  );
}

function Dim({ children }: { children: React.ReactNode }) {
  return (
    <span className="text-zinc-400 dark:text-zinc-600">{children}</span>
  );
}

function partyList(parties: { name: string | null }[]): string | null {
  const names = parties
    .map((p) => p.name?.trim())
    .filter((n): n is string => !!n);
  return names.length ? names.join(", ") : null;
}

function joinNonEmpty(
  parts: (string | null | undefined)[],
  sep: string,
): string | null {
  const kept = parts
    .map((p) => p?.trim())
    .filter((p): p is string => !!p);
  return kept.length ? kept.join(sep) : null;
}

function formatMoney(amount: number | null): string | null {
  if (amount === null || Number.isNaN(amount)) return null;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(amount);
}

function formatDays(days: number | null): string | null {
  if (days === null) return null;
  return `${days} day${days === 1 ? "" : "s"}`;
}

function titleCase(value: string | null): string | null {
  if (!value) return null;
  return value.charAt(0).toUpperCase() + value.slice(1).replace(/_/g, " ");
}

function formatPossessionType(
  type: TrecContract["possession"]["type"],
): string | null {
  if (!type) return null;
  return type === "at_closing" ? "At closing" : "After closing";
}
