import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { CAMPAIGN_STATUSES, formatUsd, type CampaignDto, type CampaignStatus } from "@mailapp/shared";
import { Plus, Search, Send } from "lucide-react";
import { api } from "../lib/api";
import { compactNumber, formatDate, relativeTime, titleCase } from "../lib/format";
import { useAuth } from "../hooks/useAuth";
import { StatusBadge } from "../components/StatusBadge";
import { EmptyState, ErrorBox, PageHeader, Spinner } from "../components/ui";

type Filter = "all" | CampaignStatus;

/** A figure that fades when it is zero, so the eye lands on the columns that have something in them. */
function Num({ value, tone }: { value: number; tone?: "warn" | "good" | "bad" }) {
  if (!value) return <span className="text-gray-300">0</span>;
  const cls = tone === "warn" ? "font-medium text-amber-700" : tone === "good" ? "font-medium text-emerald-700" : tone === "bad" ? "font-medium text-red-700" : "text-gray-900";
  return <span className={cls}>{compactNumber(value)}</span>;
}

export function CampaignsPage() {
  const { canWrite, isAdmin } = useAuth();
  const navigate = useNavigate();
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  // All campaigns are fetched once and filtered here, so the status tabs can show how many each holds.
  const q = useQuery({
    queryKey: ["campaigns", "list"],
    queryFn: () => api.get<{ items: CampaignDto[] }>("/api/campaigns"),
    refetchInterval: 30_000,
  });

  const all = q.data?.items ?? [];
  const counts = useMemo(() => {
    const c: Record<string, number> = { all: all.length };
    for (const s of CAMPAIGN_STATUSES) c[s] = all.filter((x) => x.status === s).length;
    return c;
  }, [all]);
  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return all.filter((c) => (filter === "all" || c.status === filter) && (!term || `${c.name} ${c.sourceFileName ?? ""} ${c.createdByName ?? ""}`.toLowerCase().includes(term)));
  }, [all, filter, search]);

  const tabs: Array<{ key: Filter; label: string }> = [{ key: "all", label: "All" }, ...CAMPAIGN_STATUSES.map((s) => ({ key: s as Filter, label: titleCase(s) }))];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Campaigns"
        subtitle={isAdmin ? "All campaigns" : "Campaigns you created or were given access to"}
        actions={
          canWrite && (
            <Link to="/campaigns/new" className="btn-primary">
              <Plus size={15} />
              New campaign
            </Link>
          )
        }
      />

      {q.isLoading ? (
        <Spinner />
      ) : q.error ? (
        <ErrorBox message={(q.error as Error).message} />
      ) : all.length === 0 ? (
        <EmptyState
          compact
          icon={<Send size={18} />}
          title="No campaigns yet"
          hint={canWrite ? "Upload a lead sheet to create your first campaign." : "An administrator can grant you access to a campaign."}
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-gray-200/80 bg-white shadow-card">
          {/* Toolbar: status tabs with counts, and a search box. */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200/80 px-4 py-3">
            <div role="tablist" aria-label="Filter by status" className="flex flex-wrap gap-1">
              {tabs.map((t) => (
                <button
                  key={t.key}
                  role="tab"
                  aria-selected={filter === t.key}
                  onClick={() => setFilter(t.key)}
                  className={
                    "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors " +
                    (filter === t.key ? "bg-gray-100 text-gray-900" : "text-gray-500 hover:bg-gray-50 hover:text-gray-800")
                  }
                >
                  {t.label}
                  <span className={"rounded-full px-1.5 text-2xs tabular-nums " + (filter === t.key ? "bg-white text-gray-700" : "bg-gray-100 text-gray-500")}>{counts[t.key] ?? 0}</span>
                </button>
              ))}
            </div>
            <div className="relative w-full sm:w-64">
              <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" aria-hidden="true" />
              <input className="input pl-8" placeholder="Search campaigns" aria-label="Search campaigns" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
          </div>

          {rows.length === 0 ? (
            <div className="px-4 py-10 text-center text-sm text-gray-500">No campaigns match your filters.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="table [&_td]:px-2.5 [&_th]:px-2.5">
                <thead>
                  <tr>
                    <th className="!pl-4">Campaign</th>
                    <th>Status</th>
                    <th className="text-right">Leads</th>
                    <th>Needs attention</th>
                    <th className="text-right">Sent</th>
                    <th className="text-right">Replied</th>
                    <th className="text-right">Bounced</th>
                    <th className="text-right">Cost</th>
                    <th>Owner</th>
                    <th className="!pr-4"></th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((c) => {
                    const k = c.counts;
                    const attention = [
                      k.pendingReview > 0 && { label: `${k.pendingReview} to review`, to: `/campaigns/${c.id}?tab=review`, cls: "bg-amber-50 text-amber-800 ring-amber-200" },
                      k.onHold > 0 && { label: `${k.onHold} on hold`, to: `/campaigns/${c.id}?tab=leads`, cls: "bg-gray-100 text-gray-700 ring-gray-200" },
                      k.failed > 0 && { label: `${k.failed} failed`, to: `/campaigns/${c.id}?tab=leads`, cls: "bg-red-50 text-red-700 ring-red-200" },
                    ].filter(Boolean) as Array<{ label: string; to: string; cls: string }>;
                    return (
                      <tr key={c.id} className="cursor-pointer" onClick={() => navigate(`/campaigns/${c.id}`)}>
                        <td className="max-w-[15rem] !pl-4">
                          <Link to={`/campaigns/${c.id}`} title={c.name} onClick={(e) => e.stopPropagation()} className="block truncate font-medium text-gray-900 hover:text-brand-700">
                            {c.name}
                          </Link>
                          <div className="mt-0.5 truncate text-xs text-gray-500">
                            {c.approvalMode === "manual" ? "Manual review" : "Auto approval"} · created {formatDate(c.createdAt, false)}
                            {c.sourceFileName ? ` · ${c.sourceFileName}` : ""}
                          </div>
                        </td>
                        <td>
                          <StatusBadge status={c.status} />
                        </td>
                        <td className="text-right tabular-nums">{compactNumber(k.total)}</td>
                        <td className="min-w-[13.5rem]">
                          {attention.length === 0 ? (
                            <span className="text-gray-300">None</span>
                          ) : (
                            <div className="flex flex-wrap gap-1">
                              {attention.map((a) => (
                                <Link
                                  key={a.label}
                                  to={a.to}
                                  onClick={(e) => e.stopPropagation()}
                                  className={"whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset hover:opacity-80 " + a.cls}
                                >
                                  {a.label}
                                </Link>
                              ))}
                            </div>
                          )}
                        </td>
                        <td className="text-right tabular-nums">
                          <Num value={k.sent} />
                        </td>
                        <td className="text-right tabular-nums">
                          <Num value={k.replied} tone="good" />
                        </td>
                        <td className="text-right tabular-nums">
                          <Num value={k.bounced} tone="bad" />
                        </td>
                        <td className="whitespace-nowrap text-right tabular-nums" title={`${c.ai.researchModelLabel} for research, ${c.ai.draftModelLabel} for drafting`}>
                          <div className="text-gray-900">
                            {formatUsd(c.cost.totalMicroUsd)}
                            {c.ai.usesBatch && <span className="ml-1 text-[10px] text-emerald-700">batch</span>}
                          </div>
                          <div className="text-xs text-gray-400">{formatUsd(c.cost.perEmailMicroUsd)} / email</div>
                        </td>
                        <td className="whitespace-nowrap text-xs">
                          <div className="text-gray-800">{c.createdByName ?? <span className="text-gray-400">—</span>}</div>
                          <div className="text-gray-400">{c.myAccess !== "full" ? `${c.myAccess} access` : `updated ${relativeTime(c.updatedAt)}`}</div>
                        </td>
                        <td className="whitespace-nowrap !pr-4 text-right" onClick={(e) => e.stopPropagation()}>
                          {c.status === "draft" && c.myAccess === "full" ? (
                            <Link to={`/campaigns/${c.id}?tab=settings`} className="btn-secondary btn-sm" title="Draft campaigns can be edited until they are started">
                              Edit
                            </Link>
                          ) : (
                            <span className="text-xs text-gray-400" title="Settings lock once a campaign is started">
                              {c.status === "draft" ? "" : "locked"}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <div className="border-t border-gray-100 px-4 py-2 text-xs text-gray-500">
            {rows.length} of {all.length} campaign{all.length === 1 ? "" : "s"}
          </div>
        </div>
      )}
    </div>
  );
}
