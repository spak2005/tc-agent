import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import {
  classifyExtraction,
  type ExtractionState,
  type TrecContract,
} from "@/lib/contracts/schema";
import { UploadContractButton } from "./UploadContractButton";

/**
 * Dashboard — landing page after sign-in. Slice 2 surface:
 *
 *   - Upload affordance (UploadContractButton).
 *   - List of the user's previously uploaded contracts, newest
 *     first, each linking to its /contracts/[id] page.
 *
 * Empty state explicitly tells the user where to start. The list
 * shows extraction status (Ready / Reading / Failed) per contract
 * so they can spot stuck rows at a glance.
 */
export default async function DashboardPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    redirect("/login");
  }

  // RLS scopes this to the user's own rows. Order newest first so the
  // most recent upload is at the top — typical agent workflow is
  // working through the freshest contract.
  const { data: contracts, error } = await supabase
    .from("contracts")
    .select("id, pdf_url, extracted_json, created_at")
    .order("created_at", { ascending: false });

  if (error) {
    console.error("[dashboard] failed to load contracts:", error);
  }

  return (
    <section className="mx-auto w-full max-w-3xl px-6 py-12">
      <div className="flex items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
            Your contracts
          </h1>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            Signed in as{" "}
            <span className="font-medium text-zinc-900 dark:text-zinc-50">
              {user.email}
            </span>
            .
          </p>
        </div>
        <UploadContractButton userId={user.id} />
      </div>

      <div className="mt-8">
        {!contracts || contracts.length === 0 ? (
          <EmptyState />
        ) : (
          <ul className="divide-y divide-black/5 overflow-hidden rounded-lg border border-black/10 bg-white dark:divide-white/5 dark:border-white/10 dark:bg-zinc-950">
            {contracts.map((contract) => (
              <ContractRow
                key={contract.id}
                id={contract.id}
                createdAt={contract.created_at}
                state={classifyExtraction(contract.extracted_json)}
              />
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

function EmptyState() {
  return (
    <div className="rounded-lg border border-dashed border-black/15 bg-white p-10 text-center dark:border-white/15 dark:bg-zinc-950">
      <p className="text-sm font-medium text-zinc-900 dark:text-zinc-50">
        No contracts yet
      </p>
      <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
        Click{" "}
        <span className="font-medium text-zinc-900 dark:text-zinc-50">
          Upload contract
        </span>{" "}
        above to add a signed TREC 1-4 family resale PDF.
      </p>
    </div>
  );
}

function ContractRow({
  id,
  createdAt,
  state,
}: {
  id: string;
  createdAt: string;
  state: ExtractionState;
}) {
  const summary = renderSummary(state);
  const status = renderStatus(state);

  return (
    <li>
      <Link
        href={`/contracts/${id}`}
        className="flex items-center justify-between gap-4 px-4 py-3 transition hover:bg-zinc-50 dark:hover:bg-zinc-900"
      >
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-zinc-900 dark:text-zinc-50">
            {summary}
          </p>
          <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
            Uploaded {formatDate(createdAt)}
          </p>
        </div>
        {status}
      </Link>
    </li>
  );
}

function renderSummary(state: ExtractionState): string {
  if (state.kind !== "ready") return "Untitled contract";
  return contractDisplayTitle(state.data);
}

/**
 * Pick the most useful one-line label for a contract. Property
 * address is the strongest identifier; fall back to buyer/seller
 * names; final fallback is generic.
 */
function contractDisplayTitle(c: TrecContract): string {
  const street = c.property.streetAddress?.trim();
  const city = c.property.city?.trim();
  if (street) {
    return city ? `${street}, ${city}` : street;
  }
  const buyers = c.parties.buyers
    .map((b) => b.name?.trim())
    .filter((n): n is string => !!n);
  const sellers = c.parties.sellers
    .map((s) => s.name?.trim())
    .filter((n): n is string => !!n);
  if (buyers.length && sellers.length) {
    return `${sellers.join(", ")} → ${buyers.join(", ")}`;
  }
  return "Untitled contract";
}

function renderStatus(state: ExtractionState) {
  switch (state.kind) {
    case "ready":
      return <Pill tone="ready">Ready</Pill>;
    case "pending":
      return <Pill tone="pending">Reading…</Pill>;
    case "failed":
      return <Pill tone="failed">Failed</Pill>;
  }
}

function Pill({
  children,
  tone,
}: {
  children: React.ReactNode;
  tone: "ready" | "pending" | "failed";
}) {
  const toneClass =
    tone === "ready"
      ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
      : tone === "pending"
        ? "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300"
        : "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300";
  return (
    <span
      className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide ${toneClass}`}
    >
      {children}
    </span>
  );
}

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  } catch {
    return iso;
  }
}
