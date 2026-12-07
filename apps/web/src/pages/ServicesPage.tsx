import { useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ServiceSchema, type ServiceDto, type ServiceInput } from "@mailapp/shared";
import { Briefcase, ExternalLink, Link2, Pencil, Plus, Search, Upload } from "lucide-react";
import { api } from "../lib/api";
import { useAuth } from "../hooks/useAuth";
import { useToast } from "../hooks/useToast";
import { ChipsInput } from "../components/ChipsInput";
import { ConfirmDialog, EmptyState, ErrorBox, Field, Modal, PageHeader, Spinner } from "../components/ui";

const EMPTY: ServiceInput = {
  name: "",
  description: "",
  targetAudience: "",
  valueProps: [],
  proofPoints: [],
  url: "",
  tags: [],
  isActive: true,
};

type Filter = "active" | "inactive" | "all";

/** Clamp text to a few lines without needing the line-clamp plugin. */
const clamp = (lines: number): React.CSSProperties => ({ display: "-webkit-box", WebkitLineClamp: lines, WebkitBoxOrient: "vertical", overflow: "hidden" });

const MAX_TAGS_SHOWN = 4;

/**
 * What the matcher has to work with. A service with no audience or value propositions is harder to match to a
 * prospect, so say so on the row instead of leaving it for someone to discover when a lead goes to review.
 */
function gaps(s: ServiceDto): string[] {
  const out: string[] = [];
  if (!s.targetAudience.trim()) out.push("No audience");
  if (s.valueProps.length === 0) out.push("No value propositions");
  if (s.proofPoints.length === 0) out.push("No proof points");
  return out;
}

export function ServicesPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const { canWrite } = useAuth();
  const [filter, setFilter] = useState<Filter>("active");
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<ServiceDto | "new" | null>(null);
  const [deleting, setDeleting] = useState<ServiceDto | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // Everything is fetched once and filtered here, so the tabs can show how many services each holds.
  const q = useQuery({
    queryKey: ["services", "all"],
    queryFn: () => api.get<{ items: ServiceDto[] }>("/api/services", { includeInactive: true }),
  });
  const invalidate = () => qc.invalidateQueries({ queryKey: ["services"] });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/api/services/${id}`),
    onSuccess: () => {
      toast.success("Service deactivated");
      setDeleting(null);
      invalidate();
    },
    onError: (e) => toast.error(e),
  });
  const importMut = useMutation({
    mutationFn: (f: File) => {
      const fd = new FormData();
      fd.append("file", f);
      return api.upload<{ imported: number; updated: number; errors: Array<{ row: number; reason: string }> }>("/api/services/import", fd);
    },
    onSuccess: (r) => {
      toast.success(`Imported ${r.imported}, updated ${r.updated}${r.errors.length ? `, ${r.errors.length} errors` : ""}`);
      invalidate();
    },
    onError: (e) => toast.error(e, "Import failed"),
  });

  const all = q.data?.items ?? [];
  const counts = useMemo(() => ({ active: all.filter((s) => s.isActive).length, inactive: all.filter((s) => !s.isActive).length, all: all.length }), [all]);
  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return all.filter((s) => {
      if (filter === "active" && !s.isActive) return false;
      if (filter === "inactive" && s.isActive) return false;
      return !term || `${s.name} ${s.description} ${s.targetAudience} ${s.tags.join(" ")}`.toLowerCase().includes(term);
    });
  }, [all, filter, search]);

  const tabs: Array<{ key: Filter; label: string }> = [
    { key: "active", label: "Active" },
    { key: "inactive", label: "Inactive" },
    { key: "all", label: "All" },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Services"
        subtitle="The catalogue the LLM picks from when pitching a lead"
        actions={
          <>
            <Link to="/services/landing" className="btn-secondary" title="The page recipients see when they click the link at the bottom of an email">
              <Link2 size={15} />
              Manage link page
            </Link>
            {canWrite && (
              <>
                <input
                  ref={fileRef}
                  type="file"
                  accept=".xlsx"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) importMut.mutate(f);
                    e.target.value = "";
                  }}
                />
                <button className="btn-secondary" disabled={importMut.isPending} onClick={() => fileRef.current?.click()}>
                  <Upload size={15} />
                  {importMut.isPending ? "Importing…" : "Import xlsx"}
                </button>
                <button className="btn-primary" onClick={() => setEditing("new")}>
                  <Plus size={15} />
                  Add service
                </button>
              </>
            )}
          </>
        }
      />

      {q.isLoading ? (
        <Spinner />
      ) : q.error ? (
        <ErrorBox message={(q.error as Error).message} />
      ) : all.length === 0 ? (
        <EmptyState
          compact
          icon={<Briefcase size={18} />}
          title="No services yet"
          hint="Add a service, or import a sheet with columns: name, description, target audience, value props, proof points, url, tags. With an empty catalogue, every lead goes to human review."
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-gray-200/80 bg-white shadow-card">
          {/* Toolbar: availability tabs with counts, and a search box. */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200/80 px-4 py-3">
            <div role="tablist" aria-label="Filter services" className="flex flex-wrap gap-1">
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
                  <span className={"rounded-full px-1.5 text-2xs tabular-nums " + (filter === t.key ? "bg-white text-gray-700" : "bg-gray-100 text-gray-500")}>{counts[t.key]}</span>
                </button>
              ))}
            </div>
            <div className="relative w-full sm:w-64">
              <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" aria-hidden="true" />
              <input className="input pl-8" placeholder="Search services" aria-label="Search services" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
          </div>

          {rows.length === 0 ? (
            <div className="px-4 py-10 text-center text-sm text-gray-500">No services match your filters.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="table [&_td]:px-2.5 [&_td]:align-top [&_th]:px-2.5">
                <thead>
                  <tr>
                    <th className="!pl-4">Service</th>
                    <th>Audience</th>
                    <th>Tags</th>
                    <th>Status</th>
                    {canWrite && <th className="!pr-4"></th>}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((s) => {
                    const missing = gaps(s);
                    const shown = s.tags.slice(0, MAX_TAGS_SHOWN);
                    const hidden = s.tags.slice(MAX_TAGS_SHOWN);
                    return (
                      <tr key={s.id} className={s.isActive ? "" : "opacity-60"}>
                        <td className="min-w-[18rem] max-w-xl !pl-4">
                          <div className="flex items-center gap-1.5">
                            <span className="font-medium text-gray-900">{s.name}</span>
                            {s.url && (
                              <a
                                href={s.url}
                                target="_blank"
                                rel="noreferrer"
                                title={s.url}
                                aria-label={`Open ${s.name} page`}
                                className="text-gray-400 hover:text-brand-700"
                              >
                                <ExternalLink size={13} />
                              </a>
                            )}
                          </div>
                          <p className="mt-0.5 text-xs leading-relaxed text-gray-600" style={clamp(2)} title={s.description}>
                            {s.description}
                          </p>
                          {missing.length > 0 && (
                            <div className="mt-1.5 flex flex-wrap gap-1">
                              {missing.map((m) => (
                                <span key={m} className="rounded-full bg-amber-50 px-2 py-0.5 text-2xs font-medium text-amber-800 ring-1 ring-inset ring-amber-200" title="Matching works best when this is filled in">
                                  {m}
                                </span>
                              ))}
                            </div>
                          )}
                        </td>
                        <td className="min-w-[12rem] max-w-xs text-xs text-gray-600">
                          {s.targetAudience ? <span style={clamp(3)} title={s.targetAudience}>{s.targetAudience}</span> : <span className="text-gray-300">Not set</span>}
                        </td>
                        <td className="min-w-[11rem] max-w-xs">
                          {s.tags.length === 0 ? (
                            <span className="text-xs text-gray-300">None</span>
                          ) : (
                            <div className="flex flex-wrap gap-1">
                              {shown.map((t) => (
                                <span key={t} className="rounded-md bg-gray-100 px-1.5 py-0.5 text-2xs text-gray-700">
                                  {t}
                                </span>
                              ))}
                              {hidden.length > 0 && (
                                <span className="rounded-md bg-gray-50 px-1.5 py-0.5 text-2xs text-gray-500" title={hidden.join(", ")}>
                                  +{hidden.length}
                                </span>
                              )}
                            </div>
                          )}
                        </td>
                        <td>
                          <span
                            className={
                              "inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset " +
                              (s.isActive ? "bg-emerald-50 text-emerald-700 ring-emerald-200" : "bg-gray-100 text-gray-600 ring-gray-200")
                            }
                          >
                            <span className={"h-1.5 w-1.5 rounded-full " + (s.isActive ? "bg-emerald-500" : "bg-gray-400")} aria-hidden="true" />
                            {s.isActive ? "Active" : "Inactive"}
                          </span>
                        </td>
                        {canWrite && (
                          <td className="whitespace-nowrap !pr-4 text-right">
                            <button className="btn-ghost btn-sm" onClick={() => setEditing(s)}>
                              <Pencil size={13} />
                              Edit
                            </button>
                            {s.isActive && (
                              <button className="btn-ghost btn-sm text-red-700" onClick={() => setDeleting(s)}>
                                Deactivate
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
      {editing && (
        <ServiceForm
          initial={editing === "new" ? EMPTY : editing}
          id={editing === "new" ? null : editing.id}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            invalidate();
          }}
        />
      )}
      <ConfirmDialog
        open={!!deleting}
        title="Deactivate service"
        message={`"${deleting?.name}" will no longer be offered to the LLM. Existing drafts are unaffected.`}
        confirmLabel="Deactivate"
        danger
        busy={remove.isPending}
        onCancel={() => setDeleting(null)}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
      />
    </div>
  );
}

function ServiceForm({ initial, id, onClose, onSaved }: { initial: ServiceInput; id: string | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [form, setForm] = useState<ServiceInput>({ ...initial });
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (body: ServiceInput) => (id ? api.patch(`/api/services/${id}`, body) : api.post("/api/services", body)),
    onSuccess: () => {
      toast.success("Service saved");
      onSaved();
    },
    onError: (e) => toast.error(e, "Save failed"),
  });
  const set = <K extends keyof ServiceInput>(k: K, v: ServiceInput[K]) => setForm((f) => ({ ...f, [k]: v }));
  const submit = () => {
    setError(null);
    const parsed = ServiceSchema.safeParse(form);
    if (!parsed.success) {
      const i = parsed.error.issues[0];
      setError(`${i.path.join(".")}: ${i.message}`);
      return;
    }
    save.mutate(parsed.data);
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={id ? "Edit service" : "Add service"}
      wide
      footer={
        <>
          <button className="btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button className="btn-primary" disabled={save.isPending} onClick={submit}>
            Save
          </button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Field label="Name">
          <input className="input" value={form.name} onChange={(e) => set("name", e.target.value)} />
        </Field>
        <Field label="URL">
          <input className="input" value={form.url} onChange={(e) => set("url", e.target.value)} placeholder="https://" />
        </Field>
        <div className="md:col-span-2">
          <Field label="Description" hint="What it is, how it is delivered, typical outcomes.">
            <textarea className="input" rows={4} value={form.description} onChange={(e) => set("description", e.target.value)} />
          </Field>
        </div>
        <div className="md:col-span-2">
          <Field label="Target audience">
            <textarea className="input" rows={2} value={form.targetAudience} onChange={(e) => set("targetAudience", e.target.value)} />
          </Field>
        </div>
        <Field label="Value propositions">
          <ChipsInput value={form.valueProps} onChange={(v) => set("valueProps", v)} />
        </Field>
        <Field label="Proof points / case studies">
          <ChipsInput value={form.proofPoints} onChange={(v) => set("proofPoints", v)} />
        </Field>
        <Field label="Tags">
          <ChipsInput value={form.tags} onChange={(v) => set("tags", v)} />
        </Field>
        <div className="flex items-end pb-2">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={form.isActive} onChange={(e) => set("isActive", e.target.checked)} /> Active
          </label>
        </div>
      </div>
      {error && <div className="mt-3"><ErrorBox message={error} /></div>}
    </Modal>
  );
}
