"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  Database,
  Download,
  FileSpreadsheet,
  GitMerge,
  History,
  Layers,
  LayoutDashboard,
  Lock,
  LogOut,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  Unlock,
  Upload,
  Users,
  AlertTriangle,
  Radio,
  Activity,
  Eye,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import {
  ALL_TABS,
  AppTab,
  AuditLog,
  DailyRun,
  Department,
  HamperRule,
  MasterItem,
  PoSnapshot,
  ProcessingResult,
  Profile,
  RawParsedRow,
  TempMapping,
  UserRole,
} from "@/lib/types";
import {
  downloadDepartmentsTemplate,
  downloadHamperRulesTemplate,
  downloadItemsTemplate,
  exportAllDepartmentsExcel,
  exportDepartmentExcel,
  findFuzzyMatches,
  normalizeName,
  parseDepartmentsExcel,
  parseDistributionExcel,
  parseHamperRulesExcel,
  parseItemsExcel,
  processDistributionRows,
} from "@/lib/excel-engine";

const STORAGE_KEY_PREFIX = "bakery_po_draft_";
const EXPORT_PREFS_KEY = "bakery_po_export_selected_depts_v1";
const SNAPSHOT_LOCAL_KEY = "bakery_po_24h_snapshots_v1";
const DEFAULT_EXPORT_NAMES = new Set(["classic", "bakery", "dessert"]);

interface LiveUserPresence {
  email: string;
  role: string;
  tab: AppTab;
  lastAction: string;
  updatedAt: string;
  rawRowSum?: number;
  dispatchQty?: number;
  netPoQty?: number;
  isBalanced?: boolean;
}

interface LiveActivityEvent {
  id: string;
  actor: string;
  role: string;
  action: string;
  details: string;
  time: string;
}

function formatTimeLeft(expiresAt: string) {
  const diffMs = new Date(expiresAt).getTime() - Date.now();
  if (diffMs <= 0) return "Expired";
  const hrs = Math.floor(diffMs / 3600000);
  const mins = Math.floor((diffMs % 3600000) / 60000);
  return `${hrs}h ${mins}m left`;
}

function todayStr() {
  return new Date().toISOString().slice(0, 10);
}

export default function AppPage() {
  const [sessionEmail, setSessionEmail] = useState<string | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [authError, setAuthError] = useState("");

  const [tab, setTab] = useState<AppTab>("dashboard");
  const [departments, setDepartments] = useState<Department[]>([]);
  const [items, setItems] = useState<MasterItem[]>([]);
  const [hamperRules, setHamperRules] = useState<HamperRule[]>([]);
  const [runs, setRuns] = useState<DailyRun[]>([]);
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [allProfiles, setAllProfiles] = useState<Profile[]>([]);

  // Daily import state (auto-resets next day)
  const [runDate, setRunDate] = useState(() => todayStr());
  const [rawRows, setRawRows] = useState<RawParsedRow[]>([]);
  const [tempMappings, setTempMappings] = useState<Record<string, TempMapping>>({});
  const [dispatchOverrides, setDispatchOverrides] = useState<
    Record<string, { qty?: number; includeInPo?: boolean; targetDept?: string }>
  >({});
  const [showUnmappedModal, setShowUnmappedModal] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string>("");

  // Edit Master Item Modal state
  const [editingItem, setEditingItem] = useState<MasterItem | null>(null);
  const [snapshots, setSnapshots] = useState<PoSnapshot[]>([]);
  const [previewSnapshot, setPreviewSnapshot] = useState<PoSnapshot | null>(null);

  // Realtime live workspace state (visible to all users, highlighted for Super Admin)
  const [liveUsers, setLiveUsers] = useState<LiveUserPresence[]>([]);
  const [liveFeed, setLiveFeed] = useState<LiveActivityEvent[]>([]);
  const [liveConnected, setLiveConnected] = useState(false);
  const [lastLiveAction, setLastLiveAction] = useState("Viewing Dashboard");
  const liveChannelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);

  // Forms
  const [newDeptName, setNewDeptName] = useState("");
  const [itemForm, setItemForm] = useState({
    name: "",
    department_id: "",
    category: "Cakes",
    unit: "Piece",
    is_dispatch: false,
  });
  const [hamperForm, setHamperForm] = useState({
    parent_item_id: "",
    component_item_id: "",
    qty_per_hamper: "1",
    keep_parent_in_po: false,
  });
  const [newUserForm, setNewUserForm] = useState({
    email: "",
    password: "",
    full_name: "",
    role: "planner" as UserRole,
    allowed_tabs: ["dashboard", "import", "export", "catalog", "hampers", "history"] as AppTab[],
  });

  const [activeExportDept, setActiveExportDept] = useState<string>("Bakery");
  const [selectedExportDepts, setSelectedExportDepts] = useState<string[]>([]);
  const [exportPrefsLoaded, setExportPrefsLoaded] = useState(false);

  // Move Dispatch Item permanently modal state
  const [movingDispatchItem, setMovingDispatchItem] = useState<{
    itemName: string;
    department_id: string;
    category: string;
    unit: string;
    qty: number;
  } | null>(null);

  const isSuperAdmin = profile?.role === "super_admin";
  const isAdmin = profile?.role === "admin" || isSuperAdmin;
  const isViewer = profile?.role === "viewer";

  // Load saved "Download All POs" department checkboxes (default: Classic, Bakery, Dessert only — no Dispatch)
  useEffect(() => {
    if (!departments.length || exportPrefsLoaded) return;
    try {
      const saved = localStorage.getItem(EXPORT_PREFS_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          setSelectedExportDepts(parsed);
          setExportPrefsLoaded(true);
          return;
        }
      }
    } catch {
      // ignore storage errors
    }
    const defaults = departments
      .filter((d) => DEFAULT_EXPORT_NAMES.has(d.name.trim().toLowerCase()))
      .map((d) => d.name);
    setSelectedExportDepts(defaults.length > 0 ? defaults : departments.map((d) => d.name));
    setExportPrefsLoaded(true);
  }, [departments, exportPrefsLoaded]);

  // Persist checkbox selection whenever changed
  useEffect(() => {
    if (!exportPrefsLoaded) return;
    try {
      localStorage.setItem(EXPORT_PREFS_KEY, JSON.stringify(selectedExportDepts));
    } catch {
      // ignore storage errors
    }
  }, [selectedExportDepts, exportPrefsLoaded]);

  // Auto-load draft ONLY if it belongs to today; otherwise clear old days automatically
  useEffect(() => {
    try {
      const today = todayStr();
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const key = localStorage.key(i);
        if (key && key.startsWith(STORAGE_KEY_PREFIX) && key !== `${STORAGE_KEY_PREFIX}${today}`) {
          localStorage.removeItem(key);
        }
      }
      const saved = localStorage.getItem(`${STORAGE_KEY_PREFIX}${today}`);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed.rawRows)) setRawRows(parsed.rawRows);
        if (parsed.tempMappings) setTempMappings(parsed.tempMappings);
        if (parsed.dispatchOverrides) setDispatchOverrides(parsed.dispatchOverrides);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  // Save draft to localStorage under today's date
  useEffect(() => {
    try {
      const today = todayStr();
      if (rawRows.length > 0) {
        localStorage.setItem(
          `${STORAGE_KEY_PREFIX}${today}`,
          JSON.stringify({ rawRows, tempMappings, dispatchOverrides })
        );
      } else {
        localStorage.removeItem(`${STORAGE_KEY_PREFIX}${today}`);
      }
    } catch {
      // ignore storage errors
    }
  }, [rawRows, tempMappings, dispatchOverrides]);

  useEffect(() => {
    const init = async () => {
      const { data } = await supabase.auth.getSession();
      if (data.session?.user) {
        setSessionEmail(data.session.user.email || null);
        await loadAllData(data.session.user.id);
      }
      setAuthLoading(false);
    };
    init();

    const { data: sub } = supabase.auth.onAuthStateChange(async (_event, session) => {
      if (session?.user) {
        setSessionEmail(session.user.email || null);
        await loadAllData(session.user.id);
      } else {
        setSessionEmail(null);
        setProfile(null);
      }
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  async function loadAllData(userId?: string) {
    const [dRes, iRes, hRes, rRes, lRes, prRes] = await Promise.all([
      supabase.from("departments").select("*").order("name"),
      supabase.from("items").select("*").order("name"),
      supabase.from("hamper_rules").select("*"),
      supabase.from("daily_runs").select("*").order("run_date", { ascending: false }).limit(30),
      supabase.from("audit_logs").select("*").order("created_at", { ascending: false }).limit(50),
      supabase.from("profiles").select("*").order("email"),
    ]);
    if (dRes.data) {
      setDepartments(dRes.data);
      if (!itemForm.department_id && dRes.data[0]) {
        setItemForm((f) => ({ ...f, department_id: dRes.data[0].id }));
      }
    }
    if (iRes.data) setItems(iRes.data);
    if (hRes.data) setHamperRules(hRes.data);
    if (rRes.data) setRuns(rRes.data);
    if (lRes.data) setLogs(lRes.data);
    if (prRes.data) setAllProfiles(prRes.data as Profile[]);

    // Load 24-hour PO snapshots (Supabase first, merged with any local fallback)
    const nowIso = new Date().toISOString();
    let dbSnaps: PoSnapshot[] = [];
    const snapRes = await supabase
      .from("po_snapshots")
      .select("*")
      .gt("expires_at", nowIso)
      .order("created_at", { ascending: false })
      .limit(100);
    if (!snapRes.error && snapRes.data) {
      dbSnaps = snapRes.data as PoSnapshot[];
    }
    try {
      const rawLocal = localStorage.getItem(SNAPSHOT_LOCAL_KEY);
      const localList: PoSnapshot[] = rawLocal ? JSON.parse(rawLocal) : [];
      const activeLocal = localList.filter((s) => new Date(s.expires_at).getTime() > Date.now());
      localStorage.setItem(SNAPSHOT_LOCAL_KEY, JSON.stringify(activeLocal.slice(0, 50)));
      const seen = new Set(dbSnaps.map((s) => s.id));
      const merged = [...dbSnaps, ...activeLocal.filter((s) => !seen.has(s.id))].sort(
        (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
      );
      setSnapshots(merged);
    } catch {
      setSnapshots(dbSnaps);
    }

    if (userId) {
      const pRes = await supabase.from("profiles").select("*").eq("id", userId).single();
      if (pRes.data) setProfile(pRes.data as Profile);
    }
  }

  const unmappedRows = useMemo(() => {
    const known = new Set(items.map((i) => normalizeName(i.name)));
    return rawRows.filter((r) => !known.has(normalizeName(r.itemName)) && !tempMappings[r.itemName]);
  }, [rawRows, items, tempMappings]);

  const result: ProcessingResult | null = useMemo(() => {
    if (!rawRows.length) return null;
    return processDistributionRows(
      rawRows,
      items,
      departments,
      hamperRules,
      tempMappings,
      dispatchOverrides
    );
  }, [rawRows, items, departments, hamperRules, tempMappings, dispatchOverrides]);

  function broadcastActivity(action: string, details: string) {
    setLastLiveAction(`${action}: ${details}`);
    const ch = liveChannelRef.current;
    if (!ch || !sessionEmail) return;
    const event: LiveActivityEvent = {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      actor: sessionEmail,
      role: profile?.role || "planner",
      action,
      details,
      time: new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
    };
    setLiveFeed((prev) => [event, ...prev].slice(0, 40));
    ch.send({
      type: "broadcast",
      event: "live_activity",
      payload: event,
    });
  }

  // Subscribe to Supabase Realtime (Presence + Live Broadcast + Postgres DB Sync)
  useEffect(() => {
    if (!sessionEmail) {
      setLiveUsers([]);
      setLiveConnected(false);
      return;
    }

    const channel = supabase.channel("bakery_live_workspace", {
      config: { presence: { key: sessionEmail } },
    });

    channel
      .on("presence", { event: "sync" }, () => {
        const state = channel.presenceState<LiveUserPresence>();
        const users: LiveUserPresence[] = [];
        Object.values(state).forEach((entries) => {
          if (entries && entries[0]) users.push(entries[0]);
        });
        users.sort((a, b) => a.email.localeCompare(b.email));
        setLiveUsers(users);
      })
      .on("broadcast", { event: "live_activity" }, ({ payload }) => {
        if (!payload) return;
        const evt = payload as LiveActivityEvent;
        setLiveFeed((prev) => {
          if (prev.some((x) => x.id === evt.id)) return prev;
          return [evt, ...prev].slice(0, 40);
        });
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "items" }, () => {
        loadAllData(profile?.id);
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "departments" }, () => {
        loadAllData(profile?.id);
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "hamper_rules" }, () => {
        loadAllData(profile?.id);
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "daily_runs" }, () => {
        loadAllData(profile?.id);
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "audit_logs" }, () => {
        loadAllData(profile?.id);
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "po_snapshots" }, () => {
        loadAllData(profile?.id);
      })
      .subscribe(async (status) => {
        if (status === "SUBSCRIBED") {
          setLiveConnected(true);
          await channel.track({
            email: sessionEmail,
            role: profile?.role || "planner",
            tab,
            lastAction: lastLiveAction,
            updatedAt: new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }),
            rawRowSum: result?.rawRowSum ?? 0,
            dispatchQty: result?.dispatchRemovedQty ?? 0,
            netPoQty: result?.netPoQty ?? 0,
            isBalanced: result?.isBalanced ?? true,
          });
        } else if (status === "CLOSED" || status === "CHANNEL_ERROR") {
          setLiveConnected(false);
        }
      });

    liveChannelRef.current = channel;

    return () => {
      liveChannelRef.current = null;
      supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionEmail, profile?.role]);

  // Update presence whenever user switches tab, updates action, or draft totals change
  useEffect(() => {
    const ch = liveChannelRef.current;
    if (!ch || !sessionEmail || !liveConnected) return;
    ch.track({
      email: sessionEmail,
      role: profile?.role || "planner",
      tab,
      lastAction: lastLiveAction,
      updatedAt: new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }),
      rawRowSum: result?.rawRowSum ?? 0,
      dispatchQty: result?.dispatchRemovedQty ?? 0,
      netPoQty: result?.netPoQty ?? 0,
      isBalanced: result?.isBalanced ?? true,
    });
  }, [tab, lastLiveAction, result?.rawRowSum, result?.dispatchRemovedQty, result?.netPoQty, result?.isBalanced, liveConnected, sessionEmail, profile?.role]);

  async function savePoSnapshot(
    action: PoSnapshot["action"],
    note: string,
    overrideRows?: RawParsedRow[],
    overrideTempMappings?: Record<string, TempMapping>,
    overrideDispatchOverrides?: Record<string, { qty?: number; includeInPo?: boolean; targetDept?: string }>
  ) {
    const snapRows = overrideRows ?? rawRows;
    if (!snapRows.length) return;
    const snapTemp = overrideTempMappings ?? tempMappings;
    const snapDisp = overrideDispatchOverrides ?? dispatchOverrides;
    const computed = processDistributionRows(
      snapRows,
      items,
      departments,
      hamperRules,
      snapTemp,
      snapDisp
    );
    const now = new Date();
    const expires = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    const snapRecord = {
      run_date: runDate,
      action,
      actor_email: sessionEmail || "unknown",
      actor_role: profile?.role || "planner",
      note,
      raw_row_sum: computed.rawRowSum,
      dispatch_qty: computed.dispatchRemovedQty,
      net_po_qty: computed.netPoQty,
      is_balanced: computed.isBalanced,
      raw_rows: snapRows,
      temp_mappings: snapTemp,
      dispatch_overrides: snapDisp,
      created_at: now.toISOString(),
      expires_at: expires.toISOString(),
    };

    const { data, error } = await supabase.from("po_snapshots").insert(snapRecord).select().single();
    const finalSnap: PoSnapshot = {
      ...snapRecord,
      id: data?.id || `local_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    };
    if (error) {
      // Still persist locally if SQL table hasn't been created yet
      try {
        const rawLocal = localStorage.getItem(SNAPSHOT_LOCAL_KEY);
        const list: PoSnapshot[] = rawLocal ? JSON.parse(rawLocal) : [];
        const active = [finalSnap, ...list].filter((s) => new Date(s.expires_at).getTime() > Date.now()).slice(0, 50);
        localStorage.setItem(SNAPSHOT_LOCAL_KEY, JSON.stringify(active));
      } catch {
        // ignore storage errors
      }
    }
    setSnapshots((prev) => [finalSnap, ...prev.filter((s) => s.id !== finalSnap.id)].slice(0, 100));
  }

  async function handleRollbackSnapshot(snap: PoSnapshot) {
    if (!confirm(`Rollback to this version from ${new Date(snap.created_at).toLocaleString("en-IN")} (${snap.action} by ${snap.actor_email})?`)) {
      return;
    }
    setRunDate(snap.run_date);
    setRawRows(snap.raw_rows || []);
    setTempMappings(snap.temp_mappings || {});
    setDispatchOverrides(snap.dispatch_overrides || {});
    setStatusMsg(
      `Rolled back to snapshot (${snap.action}) from ${new Date(snap.created_at).toLocaleTimeString("en-IN")} by ${snap.actor_email}.`
    );
    broadcastActivity(
      "Rollback Restore",
      `Restored ${snap.run_date} (${snap.action}) | Net PO: ${snap.net_po_qty}`
    );
    await savePoSnapshot(
      "ROLLBACK_RESTORE",
      `Restored snapshot from ${new Date(snap.created_at).toLocaleTimeString("en-IN")} (${snap.actor_email})`,
      snap.raw_rows || [],
      snap.temp_mappings || {},
      snap.dispatch_overrides || {}
    );
    setTab("export");
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setAuthError("");
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) setAuthError(error.message);
  }

  async function handleLogout() {
    await supabase.auth.signOut();
  }

  async function handleResetImport() {
    if (!confirm("Clear today's imported distribution plan and reset? (A 24-hour backup will be saved for Super Admin.)")) return;
    await savePoSnapshot("RESET_DELETE", `Deleted/reset draft (${rawRows.length} items)`);
    setRawRows([]);
    setTempMappings({});
    setDispatchOverrides({});
    localStorage.removeItem(`${STORAGE_KEY_PREFIX}${todayStr()}`);
    setStatusMsg("Daily import cleared. Ready for a fresh upload.");
    broadcastActivity("Reset Import", "Cleared today's draft import");
  }

  const existingRunForDate = useMemo(
    () => runs.find((r) => r.run_date === runDate),
    [runs, runDate]
  );
  const isLocked = existingRunForDate?.status === "finalized";

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setStatusMsg("");
    const parsed = await parseDistributionExcel(file);
    setRawRows(parsed);
    setTempMappings({});
    setDispatchOverrides({});
    const known = new Set(items.map((i) => normalizeName(i.name)));
    const hasUnknown = parsed.some((r) => !known.has(normalizeName(r.itemName)));
    if (hasUnknown) {
      setShowUnmappedModal(true);
    }
    setStatusMsg(`Imported ${parsed.length} items (Total & "All groups" summary rows removed).`);
    broadcastActivity("Excel Upload", `Uploaded ${file.name} (${parsed.length} items)`);
    await savePoSnapshot("UPLOAD", `Uploaded ${file.name} (${parsed.length} items)`, parsed, {}, {});
    e.target.value = "";
  }

  async function saveUnmappedItem(rawName: string, draft: TempMapping) {
    if (draft.savePermanent && !draft.mappedToExistingName) {
      const dept = departments.find((d) => d.name === draft.departmentName);
      const { error } = await supabase.from("items").insert({
        name: rawName,
        department_id: dept?.id || null,
        category: draft.category || "Other",
        unit: draft.unit || "Piece",
        is_dispatch: draft.isDispatch,
      });
      if (error) {
        alert("Error saving permanent item: " + error.message);
        return;
      }
      await loadAllData(profile?.id);
    } else {
      setTempMappings((prev) => ({ ...prev, [rawName]: draft }));
    }
  }

  async function handleSaveEditedItem(e: React.FormEvent) {
    e.preventDefault();
    if (!editingItem) return;
    const { error } = await supabase
      .from("items")
      .update({
        name: editingItem.name.trim(),
        department_id: editingItem.department_id || null,
        category: editingItem.category.trim() || "Other",
        unit: editingItem.unit.trim() || "Piece",
        is_dispatch: editingItem.is_dispatch,
      })
      .eq("id", editingItem.id);
    if (error) {
      alert("Update failed: " + error.message);
      return;
    }
    setEditingItem(null);
    setStatusMsg(`Updated item "${editingItem.name}".`);
    broadcastActivity("Edit Item", `Updated "${editingItem.name}" (${editingItem.category})`);
    await loadAllData(profile?.id);
  }

  function toggleExportDept(name: string) {
    setSelectedExportDepts((prev) =>
      prev.includes(name) ? prev.filter((d) => d !== name) : [...prev, name]
    );
  }

  async function handleMoveDispatchPermanent(e: React.FormEvent) {
    e.preventDefault();
    if (!movingDispatchItem) return;
    const { itemName, department_id, category, unit, qty } = movingDispatchItem;
    if (!department_id) {
      alert("Please select a department.");
      return;
    }

    const existing = items.find((i) => normalizeName(i.name) === normalizeName(itemName));
    if (existing) {
      const { error } = await supabase
        .from("items")
        .update({
          department_id,
          category: category.trim() || "Other",
          unit: unit.trim() || existing.unit || "Piece",
          is_dispatch: false,
        })
        .eq("id", existing.id);
      if (error) {
        alert("Failed to move item permanently: " + error.message);
        return;
      }
    } else {
      const { error } = await supabase.from("items").insert({
        name: itemName,
        department_id,
        category: category.trim() || "Other",
        unit: unit.trim() || "Piece",
        is_dispatch: false,
      });
      if (error) {
        alert("Failed to save item permanently: " + error.message);
        return;
      }
    }

    // Clear any temporary override for this item so Master Catalog rule takes over immediately
    setDispatchOverrides((prev) => {
      const next = { ...prev };
      delete next[itemName];
      return next;
    });

    // If user also edited qty for today, update rawRows qty
    setRawRows((prev) =>
      prev.map((r) =>
        normalizeName(r.itemName) === normalizeName(itemName) ? { ...r, qty } : r
      )
    );

    const targetDeptName = departments.find((d) => d.id === department_id)?.name || "Department";
    setMovingDispatchItem(null);
    setStatusMsg(
      `"${itemName}" permanently removed from Dispatch and added to ${targetDeptName} (${category.trim() || "Other"}).`
    );
    broadcastActivity("Moved from Dispatch", `"${itemName}" -> ${targetDeptName} (${category.trim() || "Other"})`);
    await savePoSnapshot("DISPATCH_MOVE", `Moved "${itemName}" to ${targetDeptName} (${category.trim() || "Other"})`);
    await loadAllData(profile?.id);
  }

  async function handleFinalizeRun() {
    if (!result || !result.isBalanced) return;
    if (isLocked) {
      alert("This date is already locked. Ask Admin to unlock first.");
      return;
    }

    const { data: run, error } = await supabase
      .from("daily_runs")
      .upsert(
        {
          run_date: runDate,
          status: "finalized",
          raw_row_sum: result.rawRowSum,
          dispatch_removed_qty: result.dispatchRemovedQty,
          hamper_expanded_qty: result.hamperExpandedQty,
          hamper_added_qty: result.hamperAddedQty,
          net_po_qty: result.netPoQty,
          is_balanced: result.isBalanced,
          created_by: sessionEmail,
          locked_by: sessionEmail,
          locked_at: new Date().toISOString(),
        },
        { onConflict: "run_date" }
      )
      .select()
      .single();

    if (error || !run) {
      alert("Save failed: " + error?.message);
      return;
    }

    await supabase.from("daily_run_lines").delete().eq("run_id", run.id);
    const allLines = [
      ...result.poLines,
      ...result.dispatchLines,
      ...result.hamperExpandedLines,
    ].map((l) => ({
      run_id: run.id,
      item_name: l.itemName,
      department_name: l.departmentName,
      category: l.category,
      unit: l.unit,
      source_qty: l.sourceQty,
      added_hamper_qty: l.addedHamperQty,
      final_po_qty: l.finalPoQty,
      line_type: l.lineType,
    }));

    if (allLines.length) {
      await supabase.from("daily_run_lines").insert(allLines);
    }

    await supabase.from("audit_logs").insert({
      run_id: run.id,
      action: "FINALIZE_LOCK",
      actor_email: sessionEmail,
      details: `Locked ${runDate} | Raw=${result.rawRowSum}, Dispatch=${result.dispatchRemovedQty}, Net PO=${result.netPoQty}`,
    });

    setStatusMsg(`Date ${runDate} finalized and LOCKED.`);
    broadcastActivity("Finalize PO", `Locked ${runDate} | Net PO: ${result.netPoQty}`);
    await savePoSnapshot("FINALIZE_LOCK", `Finalized & Locked ${runDate} (Net PO: ${result.netPoQty})`);
    await loadAllData(profile?.id);
  }

  async function handleUnlockRun(run: DailyRun) {
    if (!isAdmin) return;
    await supabase
      .from("daily_runs")
      .update({ status: "draft", locked_by: null, locked_at: null })
      .eq("id", run.id);
    await supabase.from("audit_logs").insert({
      run_id: run.id,
      action: "ADMIN_UNLOCK",
      actor_email: sessionEmail,
      details: `Unlocked ${run.run_date}`,
    });
    await loadAllData(profile?.id);
  }

  async function handleAddDepartment(e: React.FormEvent) {
    e.preventDefault();
    if (!newDeptName.trim()) return;
    const { error } = await supabase.from("departments").insert({ name: newDeptName.trim() });
    if (error) alert(error.message);
    else {
      setNewDeptName("");
      await loadAllData(profile?.id);
    }
  }

  async function handleAddItem(e: React.FormEvent) {
    e.preventDefault();
    if (!itemForm.name.trim()) return;
    const { error } = await supabase.from("items").insert({
      name: itemForm.name.trim(),
      department_id: itemForm.department_id || null,
      category: itemForm.category.trim() || "Other",
      unit: itemForm.unit.trim() || "Piece",
      is_dispatch: itemForm.is_dispatch,
    });
    if (error) alert(error.message);
    else {
      setItemForm((f) => ({ ...f, name: "", is_dispatch: false }));
      await loadAllData(profile?.id);
    }
  }

  async function toggleDispatchItem(item: MasterItem) {
    await supabase.from("items").update({ is_dispatch: !item.is_dispatch }).eq("id", item.id);
    await loadAllData(profile?.id);
  }

  async function deleteItem(id: string) {
    if (!confirm("Delete this item?")) return;
    await supabase.from("items").delete().eq("id", id);
    await loadAllData(profile?.id);
  }

  async function handleAddHamperRule(e: React.FormEvent) {
    e.preventDefault();
    if (!hamperForm.parent_item_id || !hamperForm.component_item_id) return;
    const { error } = await supabase.from("hamper_rules").insert({
      parent_item_id: hamperForm.parent_item_id,
      component_item_id: hamperForm.component_item_id,
      qty_per_hamper: Number(hamperForm.qty_per_hamper) || 1,
      keep_parent_in_po: hamperForm.keep_parent_in_po,
    });
    if (error) alert(error.message);
    else await loadAllData(profile?.id);
  }

  async function deleteHamperRule(id: string) {
    await supabase.from("hamper_rules").delete().eq("id", id);
    await loadAllData(profile?.id);
  }

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/admin/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(newUserForm),
    });
    const data = await res.json();
    if (!res.ok) {
      alert(data.error || "Failed to create user.");
      return;
    }
    setStatusMsg(`User "${newUserForm.email}" created successfully.`);
    setNewUserForm({
      email: "",
      password: "",
      full_name: "",
      role: "planner",
      allowed_tabs: ["dashboard", "import", "export", "catalog", "hampers", "history"],
    });
    await loadAllData(profile?.id);
  }

  async function handleUpdateUserAccess(user: Profile, role: UserRole, allowed_tabs: AppTab[]) {
    const { error } = await supabase
      .from("profiles")
      .update({ role, allowed_tabs })
      .eq("id", user.id);
    if (error) {
      alert("Failed updating access: " + error.message);
      return;
    }
    setStatusMsg(`Updated access for ${user.email}.`);
    await loadAllData(profile?.id);
  }

  async function handleBulkDepartmentsImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const names = await parseDepartmentsExcel(file);
    if (!names.length) {
      alert("No valid department names found in Excel.");
      e.target.value = "";
      return;
    }
    const payload = names.map((name) => ({ name }));
    const { error } = await supabase.from("departments").upsert(payload, { onConflict: "name" });
    if (error) alert("Bulk department import failed: " + error.message);
    else setStatusMsg(`Bulk imported ${names.length} department(s).`);
    await loadAllData(profile?.id);
    e.target.value = "";
  }

  async function handleBulkItemsImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const rows = await parseItemsExcel(file);
    if (!rows.length) {
      alert("No valid items found in Excel.");
      e.target.value = "";
      return;
    }

    const deptMap = new Map(departments.map((d) => [normalizeName(d.name), d.id]));
    const missingDepts = Array.from(
      new Set(
        rows
          .map((r) => r.departmentName)
          .filter((name) => name && !deptMap.has(normalizeName(name)))
      )
    );
    if (missingDepts.length > 0) {
      const { data: createdDepts, error: dErr } = await supabase
        .from("departments")
        .upsert(
          missingDepts.map((name) => ({ name })),
          { onConflict: "name" }
        )
        .select();
      if (dErr) {
        alert("Failed creating departments: " + dErr.message);
        e.target.value = "";
        return;
      }
      if (createdDepts) {
        for (const d of createdDepts) deptMap.set(normalizeName(d.name), d.id);
      }
    }

    const payload = rows.map((r) => ({
      name: r.name,
      department_id: deptMap.get(normalizeName(r.departmentName)) || null,
      category: r.category,
      unit: r.unit,
      is_dispatch: r.isDispatch,
    }));

    const { error } = await supabase.from("items").upsert(payload, { onConflict: "name" });
    if (error) alert("Bulk item import failed: " + error.message);
    else setStatusMsg(`Bulk imported / updated ${payload.length} master item(s).`);
    await loadAllData(profile?.id);
    e.target.value = "";
  }

  async function handleBulkHamperRulesImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const rows = await parseHamperRulesExcel(file);
    if (!rows.length) {
      alert("No valid hamper rules found in Excel.");
      e.target.value = "";
      return;
    }

    const itemMap = new Map(items.map((i) => [normalizeName(i.name), i.id]));
    const payload: {
      parent_item_id: string;
      component_item_id: string;
      qty_per_hamper: number;
      keep_parent_in_po: boolean;
    }[] = [];
    const skipped: string[] = [];

    for (const r of rows) {
      const parentId = itemMap.get(normalizeName(r.parentName));
      const compId = itemMap.get(normalizeName(r.componentName));
      if (!parentId || !compId) {
        skipped.push(`${r.parentName} -> ${r.componentName}`);
        continue;
      }
      payload.push({
        parent_item_id: parentId,
        component_item_id: compId,
        qty_per_hamper: r.qtyPerHamper,
        keep_parent_in_po: r.keepParentInPo,
      });
    }

    if (payload.length > 0) {
      const { error } = await supabase
        .from("hamper_rules")
        .upsert(payload, { onConflict: "parent_item_id,component_item_id" });
      if (error) {
        alert("Bulk hamper import failed: " + error.message);
        e.target.value = "";
        return;
      }
    }

    setStatusMsg(
      `Bulk imported ${payload.length} hamper rule(s).` +
        (skipped.length ? ` Skipped ${skipped.length} (item not found in Master Catalog).` : "")
    );
    await loadAllData(profile?.id);
    e.target.value = "";
  }

  if (authLoading) {
    return <div className="p-10 text-center text-slate-500">Loading...</div>;
  }

  if (!sessionEmail) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-100 p-4">
        <form
          onSubmit={handleLogin}
          className="w-full max-w-md rounded-2xl bg-white p-8 shadow-sm border border-slate-200"
        >
          <h1 className="text-2xl font-bold text-slate-900">Bakery PO Automation</h1>
          <p className="mt-1 text-sm text-slate-500">Sign in to manage daily distribution & kitchen POs</p>
          {authError && (
            <div className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{authError}</div>
          )}
          <div className="mt-6 space-y-4">
            <div>
              <label className="block text-sm font-medium text-slate-700">Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700">Password</label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <button
              type="submit"
              className="w-full rounded-lg bg-slate-900 py-2.5 text-sm font-semibold text-white hover:bg-slate-800"
            >
              Sign In
            </button>
          </div>
        </form>
      </div>
    );
  }

  const navItems: { id: AppTab; label: string; icon: React.ReactNode; adminOnly?: boolean }[] = [
    { id: "dashboard", label: "Dashboard", icon: <LayoutDashboard size={18} /> },
    { id: "import", label: "Daily Import", icon: <Upload size={18} /> },
    { id: "export", label: "PO Export", icon: <FileSpreadsheet size={18} /> },
    { id: "catalog", label: "Master Catalog", icon: <Database size={18} /> },
    { id: "hampers", label: "Hamper Rules", icon: <GitMerge size={18} /> },
    { id: "departments", label: "Departments", icon: <Layers size={18} />, adminOnly: true },
    { id: "users", label: "Users & Access", icon: <Users size={18} />, adminOnly: true },
    { id: "history", label: "History & Logs", icon: <History size={18} /> },
  ];

  const allowedNav = navItems.filter((n) => {
    if (isSuperAdmin) return true;
    if (n.adminOnly && !isAdmin) return false;
    if (profile?.allowed_tabs && profile.allowed_tabs.length > 0) {
      return profile.allowed_tabs.includes(n.id);
    }
    return true;
  });

  const deptById = new Map(departments.map((d) => [d.id, d.name]));
  const itemById = new Map(items.map((i) => [i.id, i.name]));

  // Department-wise totals for PO Export Checkpoint
  const deptTotals = departments.map((d) => ({
    name: d.name,
    qty: (result?.poLines || [])
      .filter((l) => l.departmentName === d.name)
      .reduce((s, l) => s + l.finalPoQty, 0),
  }));

  return (
    <div className="flex min-h-screen">
      {/* Sidebar */}
      <aside className="w-64 shrink-0 border-r border-slate-200 bg-white flex flex-col">
        <div className="p-5 border-b border-slate-200">
          <h2 className="font-bold text-slate-900">Bakery PO App</h2>
          <p className="text-xs text-slate-500 truncate mt-1">{sessionEmail}</p>
          <div className="mt-2 flex items-center gap-2 flex-wrap">
            <span className="inline-block rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium uppercase text-slate-700">
              Role: {profile?.role || "planner"}
            </span>
            <span
              className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-semibold ${
                liveConnected
                  ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                  : "bg-slate-100 text-slate-500"
              }`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${liveConnected ? "bg-emerald-500 animate-pulse" : "bg-slate-400"}`} />
              {liveUsers.length || 1} Live
            </span>
          </div>
        </div>
        <nav className="flex-1 p-3 space-y-1">
          {allowedNav.map((n) => (
            <button
              key={n.id}
              onClick={() => setTab(n.id)}
              className={`w-full flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium ${
                tab === n.id
                  ? "bg-slate-900 text-white"
                  : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              {n.icon}
              {n.label}
            </button>
          ))}
        </nav>
        <div className="p-3 border-t border-slate-200">
          <button
            onClick={handleLogout}
            className="w-full flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-red-600 hover:bg-red-50"
          >
            <LogOut size={18} /> Logout
          </button>
        </div>
      </aside>

      {/* Main */}
      <main className="flex-1 p-6 overflow-auto">
        {statusMsg && (
          <div className="mb-4 rounded-lg bg-emerald-50 border border-emerald-200 px-4 py-2.5 text-sm text-emerald-800">
            {statusMsg}
          </div>
        )}

        {/* DASHBOARD */}
        {tab === "dashboard" && (
          <div className="space-y-6">
            <h1 className="text-2xl font-bold">Dashboard</h1>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              <div className="rounded-xl bg-white p-5 border border-slate-200">
                <p className="text-xs text-slate-500">Excel Row-Sum Total</p>
                <p className="text-2xl font-bold mt-1">{result?.rawRowSum ?? 0}</p>
              </div>
              <div className="rounded-xl bg-white p-5 border border-slate-200">
                <p className="text-xs text-slate-500">Dispatch Dept Total</p>
                <p className="text-2xl font-bold mt-1 text-amber-600">
                  {result?.dispatchRemovedQty ?? 0}
                </p>
              </div>
              <div className="rounded-xl bg-white p-5 border border-slate-200">
                <p className="text-xs text-slate-500">Net Kitchen PO Qty</p>
                <p className="text-2xl font-bold mt-1 text-emerald-600">
                  {result?.netPoQty ?? 0}
                </p>
              </div>
              <div className="rounded-xl bg-white p-5 border border-slate-200">
                <p className="text-xs text-slate-500">Reconciliation Status</p>
                <p className="text-sm font-semibold mt-2">
                  {!result
                    ? "Upload a sheet"
                    : result.isBalanced
                    ? "✅ Balanced"
                    : "⚠️ Mismatch"}
                </p>
              </div>
            </div>
            <div className="rounded-xl bg-white p-5 border border-slate-200">
              <h3 className="font-semibold mb-3">Quick Counts</h3>
              <p className="text-sm text-slate-600">
                Departments: <b>{departments.length}</b> · Master Items: <b>{items.length}</b> ·
                Dispatch Items: <b>{items.filter((i) => i.is_dispatch).length}</b> · Hamper Rules:{" "}
                <b>{hamperRules.length}</b>
              </p>
            </div>

            {/* LIVE TEAM MONITOR (Visible on all IDs, highlighted for Super Admin) */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className={`rounded-xl bg-white p-5 border ${isSuperAdmin ? "border-emerald-300 ring-1 ring-emerald-100" : "border-slate-200"}`}>
                <div className="flex items-center justify-between mb-3">
                  <h3 className="font-semibold flex items-center gap-2 text-sm">
                    <Radio size={16} className={liveConnected ? "text-emerald-600 animate-pulse" : "text-slate-400"} />
                    Live Team Workspace ({liveUsers.length} Online)
                  </h3>
                  {isSuperAdmin && (
                    <span className="rounded bg-emerald-100 px-2 py-0.5 text-[10px] font-bold uppercase text-emerald-800">
                      Super Admin Monitor
                    </span>
                  )}
                </div>
                <div className="space-y-2 max-h-64 overflow-auto">
                  {liveUsers.map((u) => (
                    <div
                      key={u.email}
                      className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-slate-900">
                          {u.email}
                          <span className="ml-2 rounded bg-white border px-1.5 py-0.5 text-[10px] uppercase text-slate-600">
                            {u.role}
                          </span>
                        </span>
                        <span className="text-[11px] text-slate-500">
                          Tab: <b className="uppercase">{u.tab}</b> · {u.updatedAt}
                        </span>
                      </div>
                      <p className="text-slate-600 truncate">Last: {u.lastAction}</p>
                      {(u.rawRowSum ?? 0) > 0 && (
                        <div className="flex flex-wrap gap-3 pt-1 text-[11px]">
                          <span>Row Sum: <b>{u.rawRowSum}</b></span>
                          <span className="text-amber-700">Dispatch: <b>{u.dispatchQty}</b></span>
                          <span className="text-emerald-700">Net PO: <b>{u.netPoQty}</b></span>
                          <span className={u.isBalanced ? "text-emerald-700 font-semibold" : "text-red-600 font-semibold"}>
                            {u.isBalanced ? "✅ Balanced" : "⚠️ Mismatch"}
                          </span>
                        </div>
                      )}
                    </div>
                  ))}
                  {liveUsers.length === 0 && (
                    <p className="text-xs text-slate-400">Connecting to live workspace...</p>
                  )}
                </div>
              </div>

              <div className="rounded-xl bg-white p-5 border border-slate-200">
                <h3 className="font-semibold flex items-center gap-2 text-sm mb-3">
                  <Activity size={16} className="text-blue-600" />
                  Live Activity Feed (Real-Time)
                </h3>
                <div className="space-y-2 max-h-64 overflow-auto">
                  {liveFeed.map((ev) => (
                    <div
                      key={ev.id}
                      className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-xs"
                    >
                      <div className="flex items-center justify-between text-[11px] text-slate-500">
                        <span className="font-semibold text-slate-800">
                          {ev.actor} <span className="uppercase text-[10px]">({ev.role})</span>
                        </span>
                        <span>{ev.time}</span>
                      </div>
                      <p className="mt-0.5 text-slate-700">
                        <b>{ev.action}:</b> {ev.details}
                      </p>
                    </div>
                  ))}
                  {liveFeed.length === 0 && (
                    <p className="text-xs text-slate-400">
                      Jab koi bhi user Excel upload, edit, mapping, move ya export karega to yahan live dikhega.
                    </p>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* DAILY IMPORT */}
        {tab === "import" && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <h1 className="text-2xl font-bold">Daily Import & Process</h1>
              <div className="flex items-center gap-3">
                <input
                  type="date"
                  value={runDate}
                  onChange={(e) => setRunDate(e.target.value)}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                />
                {rawRows.length > 0 && !isViewer && (
                  <button
                    onClick={handleResetImport}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-100"
                  >
                    <RotateCcw size={14} /> Reset Import
                  </button>
                )}
                {isLocked && (
                  <span className="inline-flex items-center gap-1 rounded-lg bg-red-100 px-3 py-2 text-xs font-semibold text-red-700">
                    <Lock size={14} /> LOCKED
                  </span>
                )}
              </div>
            </div>

            {!isViewer && (
              <div className="rounded-xl border-2 border-dashed border-slate-300 bg-white p-8 text-center">
                <input
                  type="file"
                  accept=".xlsx,.xls"
                  onChange={handleFileUpload}
                  className="hidden"
                  id="excel-upload"
                />
                <label
                  htmlFor="excel-upload"
                  className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800"
                >
                  <Upload size={16} /> Upload Distribution Plan (.xlsx)
                </label>
                <p className="mt-2 text-xs text-slate-500">
                  Last &quot;Total&quot; column &amp; &quot;All groups&quot; summary rows are ignored.
                  Draft auto-clears automatically the next day.
                </p>
              </div>
            )}

            {unmappedRows.length > 0 && (
              <div className="flex items-center justify-between rounded-xl bg-amber-50 border border-amber-200 p-4">
                <div className="flex items-center gap-2 text-amber-800 text-sm font-medium">
                  <AlertTriangle size={18} /> {unmappedRows.length} new / unmapped item(s) found.
                </div>
                <button
                  onClick={() => setShowUnmappedModal(true)}
                  className="rounded-lg bg-amber-600 px-4 py-1.5 text-xs font-semibold text-white"
                >
                  Review & Map Items
                </button>
              </div>
            )}

            {result && (
              <>
                <div
                  className={`rounded-xl border p-4 flex flex-wrap items-center justify-between gap-4 ${
                    result.isBalanced
                      ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                      : "bg-red-50 border-red-200 text-red-900"
                  }`}
                >
                  <div className="text-sm">
                    <b>Reconciliation:</b> Row-Sum ({result.rawRowSum}) = Dispatch Removed (
                    {result.dispatchRemovedQty}) + Hamper Expanded ({result.hamperExpandedQty}) +
                    Net PO minus Added Hamper ({result.netPoQty - result.hamperAddedQty})
                  </div>
                  <button
                    onClick={handleFinalizeRun}
                    disabled={!result.isBalanced || unmappedRows.length > 0 || isLocked || isViewer}
                    className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white disabled:opacity-40"
                  >
                    <CheckCircle2 size={14} /> Finalize & Lock PO
                  </button>
                </div>

                {result.hamperLogs.length > 0 && (
                  <div className="rounded-xl bg-white border border-slate-200 p-4">
                    <h3 className="font-semibold text-sm mb-2">Hamper Expansion Log (Child Qty + Hamper Qty)</h3>
                    <ul className="text-xs space-y-1 text-slate-700">
                      {result.hamperLogs.map((h, i) => (
                        <li key={i}>
                          • <b>{h.parentName}</b> ({h.parentQty}) × {h.qtyPerHamper} →{" "}
                          <span className="text-emerald-700 font-semibold">+{h.addedQty}</span>{" "}
                          added into <b>{h.componentName}</b>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="rounded-xl bg-white border border-slate-200 p-4">
                  <h3 className="font-semibold text-sm mb-2">
                    Dispatch Department Items ({result.dispatchLines.length} items ·{" "}
                    {result.dispatchRemovedQty} qty)
                  </h3>
                  <p className="text-xs text-slate-500 mb-2">
                    To edit quantities or permanently move a dispatch item into a department PO, open the <b>Dispatch</b> tab inside <b>PO Export</b>.
                  </p>
                  <div className="max-h-48 overflow-auto">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-slate-50">
                        <tr>
                          <th className="p-2">Item</th>
                          <th className="p-2">Category</th>
                          <th className="p-2">Removed Qty</th>
                        </tr>
                      </thead>
                      <tbody>
                        {result.dispatchLines.map((l, i) => (
                          <tr key={i} className="border-t">
                            <td className="p-2">{l.itemName}</td>
                            <td className="p-2">{l.category}</td>
                            <td className="p-2">{l.sourceQty}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {/* PO EXPORT */}
        {tab === "export" && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h1 className="text-2xl font-bold">PO Preview & Export</h1>
              <button
                disabled={!result || selectedExportDepts.length === 0}
                onClick={() => {
                  if (!result) return;
                  const deptsToDownload = departments
                    .map((d) => d.name)
                    .filter((name) => selectedExportDepts.includes(name));
                  const includeDispatch = selectedExportDepts.includes("Dispatch");
                  exportAllDepartmentsExcel(
                    deptsToDownload,
                    result.poLines,
                    includeDispatch ? result.dispatchLines : [],
                    runDate
                  );
                  broadcastActivity("PO Export", `Downloaded POs: ${deptsToDownload.join(", ")}${includeDispatch ? ", Dispatch" : ""}`);
                }}
                className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white disabled:opacity-40"
              >
                <Download size={14} /> Download Selected POs ({selectedExportDepts.length})
              </button>
            </div>

            {/* Saved Download Selection Checkboxes */}
            <div className="rounded-xl bg-white border border-slate-200 p-3 flex flex-wrap items-center gap-4">
              <span className="text-xs font-semibold text-slate-600">
                Download All me include karein (Auto-Saved):
              </span>
              {departments.map((d) => (
                <label
                  key={d.id}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={selectedExportDepts.includes(d.name)}
                    onChange={() => toggleExportDept(d.name)}
                    className="rounded border-slate-300"
                  />
                  {d.name}
                </label>
              ))}
              <label className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={selectedExportDepts.includes("Dispatch")}
                  onChange={() => toggleExportDept("Dispatch")}
                  className="rounded border-amber-400"
                />
                Dispatch
              </label>
            </div>

            {/* Department-wise Total Qty Checkpoint */}
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
              {deptTotals.map((dt) => (
                <div key={dt.name} className="rounded-xl bg-white p-4 border border-slate-200">
                  <p className="text-xs text-slate-500">{dt.name} Total Qty</p>
                  <p className="text-xl font-bold mt-1">{dt.qty}</p>
                </div>
              ))}
              <div className="rounded-xl bg-amber-50 p-4 border border-amber-200">
                <p className="text-xs text-amber-700">Dispatch Total Qty</p>
                <p className="text-xl font-bold mt-1 text-amber-800">
                  {result?.dispatchRemovedQty ?? 0}
                </p>
              </div>
              <div className="rounded-xl bg-emerald-50 p-4 border border-emerald-200">
                <p className="text-xs text-emerald-700">Grand PO Total</p>
                <p className="text-xl font-bold mt-1 text-emerald-800">
                  {result?.netPoQty ?? 0}
                </p>
              </div>
            </div>

            {/* Department Tabs + Editable Dispatch Tab */}
            <div className="flex flex-wrap gap-2">
              {departments.map((d) => (
                <button
                  key={d.id}
                  onClick={() => setActiveExportDept(d.name)}
                  className={`rounded-lg px-4 py-2 text-sm font-medium border ${
                    activeExportDept === d.name
                      ? "bg-slate-900 text-white border-slate-900"
                      : "bg-white text-slate-700 border-slate-300"
                  }`}
                >
                  {d.name}
                </button>
              ))}
              <button
                onClick={() => setActiveExportDept("Dispatch")}
                className={`rounded-lg px-4 py-2 text-sm font-medium border ${
                  activeExportDept === "Dispatch"
                    ? "bg-amber-600 text-white border-amber-600"
                    : "bg-amber-50 text-amber-800 border-amber-300"
                }`}
              >
                Dispatch (Editable)
              </button>
            </div>

            <div className="rounded-xl bg-white border border-slate-200 p-4 overflow-auto">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <h3 className="font-semibold">
                  {activeExportDept} PO ({runDate}) — 0 qty auto-hidden
                </h3>
                <button
                  disabled={!result}
                  onClick={() =>
                    result &&
                    exportDepartmentExcel(
                      activeExportDept,
                      activeExportDept === "Dispatch" ? result.dispatchLines : result.poLines,
                      runDate
                    )
                  }
                  className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white disabled:opacity-40"
                >
                  <Download size={14} /> Download {activeExportDept}.xlsx
                </button>
              </div>

              {activeExportDept === "Dispatch" ? (
                <table className="w-full text-sm text-left">
                  <thead className="bg-amber-50">
                    <tr>
                      <th className="p-2">Category</th>
                      <th className="p-2">Name</th>
                      <th className="p-2">Qty (Editable)</th>
                      <th className="p-2">Unit</th>
                      <th className="p-2">Action (Permanent)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(result?.dispatchLines || []).map((l) => (
                      <tr key={l.itemName} className="border-t">
                        <td className="p-2">{l.category}</td>
                        <td className="p-2">{l.itemName}</td>
                        <td className="p-2">
                          <input
                            type="number"
                            min={0}
                            value={dispatchOverrides[l.itemName]?.qty ?? l.sourceQty}
                            onChange={(e) =>
                              setDispatchOverrides((prev) => ({
                                ...prev,
                                [l.itemName]: {
                                  ...prev[l.itemName],
                                  qty: Number(e.target.value),
                                },
                              }))
                            }
                            className="w-24 rounded border px-2 py-1 text-xs"
                          />
                        </td>
                        <td className="p-2">{l.unit}</td>
                        <td className="p-2">
                          <button
                            disabled={isViewer}
                            onClick={() => {
                              const existing = items.find(
                                (i) => normalizeName(i.name) === normalizeName(l.itemName)
                              );
                              setMovingDispatchItem({
                                itemName: l.itemName,
                                department_id: existing?.department_id || departments[0]?.id || "",
                                category: existing?.category || l.category || "Other",
                                unit: existing?.unit || l.unit || "Piece",
                                qty: dispatchOverrides[l.itemName]?.qty ?? l.sourceQty,
                              });
                            }}
                            className="rounded bg-emerald-100 px-2.5 py-1 text-xs font-semibold text-emerald-800 hover:bg-emerald-200"
                          >
                            + Move to Dept PO (Permanent)
                          </button>
                        </td>
                      </tr>
                    ))}
                    {(!result?.dispatchLines || result.dispatchLines.length === 0) && (
                      <tr>
                        <td colSpan={5} className="p-4 text-center text-slate-400 text-xs">
                          No items currently in Dispatch department.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              ) : (
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50">
                    <tr>
                      <th className="p-2">Category</th>
                      <th className="p-2">Name</th>
                      <th className="p-2">Base Qty</th>
                      <th className="p-2">+ Hamper</th>
                      <th className="p-2">Final PO Qty</th>
                      <th className="p-2">Unit</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(result?.poLines || [])
                      .filter((l) => l.departmentName === activeExportDept && l.finalPoQty > 0)
                      .map((l, i) => (
                        <tr key={i} className="border-t">
                          <td className="p-2">{l.category}</td>
                          <td className="p-2">{l.itemName}</td>
                          <td className="p-2 text-slate-500">{l.sourceQty}</td>
                          <td className="p-2 text-emerald-700">
                            {l.addedHamperQty > 0 ? `+${l.addedHamperQty}` : "-"}
                          </td>
                          <td className="p-2 font-bold">{l.finalPoQty}</td>
                          <td className="p-2">{l.unit}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        )}

        {/* MASTER CATALOG */}
        {tab === "catalog" && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h1 className="text-2xl font-bold">Master Item Catalog & Dispatch Mapping</h1>
              {!isViewer && (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={downloadItemsTemplate}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <Download size={14} /> Download Template
                  </button>
                  <input
                    type="file"
                    accept=".xlsx,.xls"
                    id="bulk-items-upload"
                    onChange={handleBulkItemsImport}
                    className="hidden"
                  />
                  <label
                    htmlFor="bulk-items-upload"
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                  >
                    <Upload size={14} /> Bulk Import Excel
                  </label>
                </div>
              )}
            </div>
            {!isViewer && (
              <form
                onSubmit={handleAddItem}
                className="grid grid-cols-1 md:grid-cols-6 gap-2 rounded-xl bg-white border border-slate-200 p-4"
              >
                <input
                  placeholder="Item Name"
                  required
                  value={itemForm.name}
                  onChange={(e) => setItemForm({ ...itemForm, name: e.target.value })}
                  className="md:col-span-2 rounded-lg border px-3 py-2 text-sm"
                />
                <select
                  value={itemForm.department_id}
                  onChange={(e) => setItemForm({ ...itemForm, department_id: e.target.value })}
                  className="rounded-lg border px-3 py-2 text-sm"
                >
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
                <input
                  placeholder="Category"
                  value={itemForm.category}
                  onChange={(e) => setItemForm({ ...itemForm, category: e.target.value })}
                  className="rounded-lg border px-3 py-2 text-sm"
                />
                <input
                  placeholder="Unit"
                  value={itemForm.unit}
                  onChange={(e) => setItemForm({ ...itemForm, unit: e.target.value })}
                  className="rounded-lg border px-3 py-2 text-sm"
                />
                <button
                  type="submit"
                  className="inline-flex items-center justify-center gap-1 rounded-lg bg-slate-900 px-3 py-2 text-sm font-semibold text-white"
                >
                  <Plus size={16} /> Add
                </button>
                <label className="md:col-span-6 flex items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={itemForm.is_dispatch}
                    onChange={(e) => setItemForm({ ...itemForm, is_dispatch: e.target.checked })}
                  />
                  Mark as Dispatch Item (auto-moved to Dispatch department)
                </label>
              </form>
            )}
            <div className="rounded-xl bg-white border border-slate-200 overflow-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50">
                  <tr>
                    <th className="p-3">Item Name</th>
                    <th className="p-3">Department</th>
                    <th className="p-3">Category</th>
                    <th className="p-3">Unit</th>
                    <th className="p-3">Dispatch Remove?</th>
                    <th className="p-3">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((it) => (
                    <tr key={it.id} className="border-t">
                      <td className="p-3 font-medium">{it.name}</td>
                      <td className="p-3">{deptById.get(it.department_id || "") || "-"}</td>
                      <td className="p-3">{it.category}</td>
                      <td className="p-3">{it.unit}</td>
                      <td className="p-3">
                        <button
                          disabled={isViewer}
                          onClick={() => toggleDispatchItem(it)}
                          className={`rounded px-2 py-0.5 text-xs font-semibold ${
                            it.is_dispatch
                              ? "bg-amber-100 text-amber-800"
                              : "bg-slate-100 text-slate-600"
                          }`}
                        >
                          {it.is_dispatch ? "Yes (Dispatch)" : "No"}
                        </button>
                      </td>
                      <td className="p-3 flex items-center gap-3">
                        {!isViewer && (
                          <button
                            onClick={() => setEditingItem({ ...it })}
                            className="text-blue-600 hover:text-blue-800"
                            title="Edit / Move Department"
                          >
                            <Pencil size={15} />
                          </button>
                        )}
                        {isAdmin && (
                          <button
                            onClick={() => deleteItem(it.id)}
                            className="text-red-500 hover:text-red-700"
                          >
                            <Trash2 size={15} />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* HAMPER RULES */}
        {tab === "hampers" && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h1 className="text-2xl font-bold">Hamper / Combo Expansion Rules</h1>
              {!isViewer && (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={downloadHamperRulesTemplate}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <Download size={14} /> Download Template
                  </button>
                  <input
                    type="file"
                    accept=".xlsx,.xls"
                    id="bulk-hampers-upload"
                    onChange={handleBulkHamperRulesImport}
                    className="hidden"
                  />
                  <label
                    htmlFor="bulk-hampers-upload"
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                  >
                    <Upload size={14} /> Bulk Import Excel
                  </label>
                </div>
              )}
            </div>
            <p className="text-sm text-slate-600">
              Map a Hamper (parent item) to its inside component item(s). Qty from the hamper is
              automatically added into the child item&apos;s PO qty (e.g. Child 10 + Hamper 5 = 15).
            </p>
            {!isViewer && (
              <form
                onSubmit={handleAddHamperRule}
                className="grid grid-cols-1 md:grid-cols-5 gap-2 rounded-xl bg-white border border-slate-200 p-4"
              >
                <select
                  required
                  value={hamperForm.parent_item_id}
                  onChange={(e) => setHamperForm({ ...hamperForm, parent_item_id: e.target.value })}
                  className="rounded-lg border px-3 py-2 text-sm"
                >
                  <option value="">Select Hamper / Parent</option>
                  {items.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name}
                    </option>
                  ))}
                </select>
                <select
                  required
                  value={hamperForm.component_item_id}
                  onChange={(e) =>
                    setHamperForm({ ...hamperForm, component_item_id: e.target.value })
                  }
                  className="rounded-lg border px-3 py-2 text-sm"
                >
                  <option value="">Select Inside Component</option>
                  {items.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  step="any"
                  min="0.01"
                  value={hamperForm.qty_per_hamper}
                  onChange={(e) => setHamperForm({ ...hamperForm, qty_per_hamper: e.target.value })}
                  className="rounded-lg border px-3 py-2 text-sm"
                  placeholder="Qty per hamper"
                />
                <label className="flex items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={hamperForm.keep_parent_in_po}
                    onChange={(e) =>
                      setHamperForm({ ...hamperForm, keep_parent_in_po: e.target.checked })
                    }
                  />
                  Keep hamper in PO
                </label>
                <button
                  type="submit"
                  className="rounded-lg bg-slate-900 px-3 py-2 text-sm font-semibold text-white"
                >
                  Add Rule
                </button>
              </form>
            )}
            <div className="rounded-xl bg-white border border-slate-200 overflow-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50">
                  <tr>
                    <th className="p-3">Hamper (Parent)</th>
                    <th className="p-3">Inside Item (Component)</th>
                    <th className="p-3">Qty / Hamper</th>
                    <th className="p-3">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {hamperRules.map((r) => (
                    <tr key={r.id} className="border-t">
                      <td className="p-3">{itemById.get(r.parent_item_id) || "-"}</td>
                      <td className="p-3">{itemById.get(r.component_item_id) || "-"}</td>
                      <td className="p-3">{r.qty_per_hamper}</td>
                      <td className="p-3">
                        <button
                          onClick={() => deleteHamperRule(r.id)}
                          className="text-red-500 hover:text-red-700"
                        >
                          <Trash2 size={15} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* DEPARTMENTS */}
        {tab === "departments" && isAdmin && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h1 className="text-2xl font-bold">Department Manager</h1>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={downloadDepartmentsTemplate}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <Download size={14} /> Download Template
                </button>
                <input
                  type="file"
                  accept=".xlsx,.xls"
                  id="bulk-depts-upload"
                  onChange={handleBulkDepartmentsImport}
                  className="hidden"
                />
                <label
                  htmlFor="bulk-depts-upload"
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                >
                  <Upload size={14} /> Bulk Import Excel
                </label>
              </div>
            </div>
            <form onSubmit={handleAddDepartment} className="flex gap-2 max-w-md">
              <input
                value={newDeptName}
                onChange={(e) => setNewDeptName(e.target.value)}
                placeholder="New Department Name (e.g. Bread)"
                className="flex-1 rounded-lg border px-3 py-2 text-sm bg-white"
              />
              <button
                type="submit"
                className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white"
              >
                Add
              </button>
            </form>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {departments.map((d) => (
                <div key={d.id} className="rounded-xl bg-white border border-slate-200 p-4 font-medium">
                  {d.name}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* USERS & ACCESS */}
        {tab === "users" && isAdmin && (
          <div className="space-y-6">
            <h1 className="text-2xl font-bold">Users & Tab Access Management</h1>

            {/* Create New User */}
            <form
              onSubmit={handleCreateUser}
              className="rounded-xl bg-white border border-slate-200 p-5 space-y-4"
            >
              <h3 className="font-semibold text-sm">Create New User</h3>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <input
                  required
                  type="text"
                  placeholder="Full Name"
                  value={newUserForm.full_name}
                  onChange={(e) => setNewUserForm({ ...newUserForm, full_name: e.target.value })}
                  className="rounded-lg border px-3 py-2 text-sm"
                />
                <input
                  required
                  type="email"
                  placeholder="Email"
                  value={newUserForm.email}
                  onChange={(e) => setNewUserForm({ ...newUserForm, email: e.target.value })}
                  className="rounded-lg border px-3 py-2 text-sm"
                />
                <input
                  required
                  type="password"
                  placeholder="Password (min 6 chars)"
                  value={newUserForm.password}
                  onChange={(e) => setNewUserForm({ ...newUserForm, password: e.target.value })}
                  className="rounded-lg border px-3 py-2 text-sm"
                />
                <select
                  value={newUserForm.role}
                  onChange={(e) =>
                    setNewUserForm({ ...newUserForm, role: e.target.value as UserRole })
                  }
                  className="rounded-lg border px-3 py-2 text-sm"
                >
                  <option value="planner">Planner</option>
                  <option value="viewer">Viewer</option>
                  <option value="admin">Admin</option>
                  {isSuperAdmin && <option value="super_admin">Super Admin</option>}
                </select>
              </div>
              <div>
                <p className="text-xs font-medium text-slate-600 mb-2">Allowed Tabs:</p>
                <div className="flex flex-wrap gap-3">
                  {ALL_TABS.map((t) => {
                    const checked = newUserForm.allowed_tabs.includes(t.id);
                    return (
                      <label key={t.id} className="flex items-center gap-1.5 text-xs">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setNewUserForm((f) => ({
                              ...f,
                              allowed_tabs: checked
                                ? f.allowed_tabs.filter((id) => id !== t.id)
                                : [...f.allowed_tabs, t.id],
                            }))
                          }
                        />
                        {t.label}
                      </label>
                    );
                  })}
                </div>
              </div>
              <button
                type="submit"
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white"
              >
                Create User
              </button>
            </form>

            {/* Existing Users Table */}
            <div className="rounded-xl bg-white border border-slate-200 overflow-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50">
                  <tr>
                    <th className="p-3">User</th>
                    <th className="p-3">Role</th>
                    <th className="p-3">Allowed Tabs</th>
                    <th className="p-3">Save</th>
                  </tr>
                </thead>
                <tbody>
                  {allProfiles.map((u) => (
                    <UserAccessRow
                      key={u.id}
                      user={u}
                      isSuperAdmin={isSuperAdmin}
                      onSave={handleUpdateUserAccess}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* HISTORY & LOGS */}
        {tab === "history" && (
          <div className="space-y-6">
            <h1 className="text-2xl font-bold">History & Audit Logs</h1>

            {isAdmin && (
              <div className="rounded-xl bg-white border border-purple-200 ring-1 ring-purple-100 p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-bold text-sm text-purple-900 flex items-center gap-2">
                      24-Hour Deleted &amp; Modified PO Vault ({snapshots.length} saved)
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Team jitni baar bhi PO upload, edit, delete/reset ya finalize karegi, sabhi versions 24 ghante tak yahan safe rahenge. Aap Preview ya Rollback kar sakte hain.
                    </p>
                  </div>
                  <span className="rounded bg-purple-100 px-2.5 py-1 text-[10px] font-bold uppercase text-purple-800">
                    Super Admin / Admin Rollback
                  </span>
                </div>
                <div className="overflow-auto max-h-80">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-purple-50 text-purple-900">
                      <tr>
                        <th className="p-2">Time</th>
                        <th className="p-2">User</th>
                        <th className="p-2">Action</th>
                        <th className="p-2">Date</th>
                        <th className="p-2">Row Sum</th>
                        <th className="p-2">Dispatch</th>
                        <th className="p-2">Net PO</th>
                        <th className="p-2">Expiry</th>
                        <th className="p-2">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {snapshots.map((s) => (
                        <tr key={s.id} className="border-t">
                          <td className="p-2 whitespace-nowrap">
                            {new Date(s.created_at).toLocaleTimeString("en-IN", {
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </td>
                          <td className="p-2">
                            <span className="font-medium">{s.actor_email}</span>
                            <div className="text-[10px] uppercase text-slate-400">{s.actor_role}</div>
                          </td>
                          <td className="p-2">
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                                s.action === "RESET_DELETE"
                                  ? "bg-red-100 text-red-700"
                                  : s.action === "FINALIZE_LOCK"
                                  ? "bg-emerald-100 text-emerald-700"
                                  : s.action === "ROLLBACK_RESTORE"
                                  ? "bg-purple-100 text-purple-700"
                                  : "bg-blue-100 text-blue-700"
                              }`}
                            >
                              {s.action}
                            </span>
                            {s.note && <div className="text-[10px] text-slate-500 mt-0.5">{s.note}</div>}
                          </td>
                          <td className="p-2 whitespace-nowrap">{s.run_date}</td>
                          <td className="p-2">{s.raw_row_sum}</td>
                          <td className="p-2 text-amber-700">{s.dispatch_qty}</td>
                          <td className="p-2 font-bold text-emerald-700">{s.net_po_qty}</td>
                          <td className="p-2 whitespace-nowrap text-slate-500">
                            {formatTimeLeft(s.expires_at)}
                          </td>
                          <td className="p-2 whitespace-nowrap flex items-center gap-1.5">
                            <button
                              onClick={() => setPreviewSnapshot(s)}
                              className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                            >
                              <Eye size={12} /> View
                            </button>
                            <button
                              onClick={() => handleRollbackSnapshot(s)}
                              className="inline-flex items-center gap-1 rounded bg-purple-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-purple-700"
                            >
                              <RotateCcw size={12} /> Rollback
                            </button>
                          </td>
                        </tr>
                      ))}
                      {snapshots.length === 0 && (
                        <tr>
                          <td colSpan={9} className="p-4 text-center text-slate-400">
                            Last 24 hours me abhi koi PO snapshot save nahi hua hai.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
            <div className="rounded-xl bg-white border border-slate-200 overflow-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50">
                  <tr>
                    <th className="p-3">Date</th>
                    <th className="p-3">Status</th>
                    <th className="p-3">Row Sum</th>
                    <th className="p-3">Dispatch Removed</th>
                    <th className="p-3">Net PO</th>
                    <th className="p-3">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {runs.map((r) => (
                    <tr key={r.id} className="border-t">
                      <td className="p-3 font-medium">{r.run_date}</td>
                      <td className="p-3 uppercase text-xs font-semibold">{r.status}</td>
                      <td className="p-3">{r.raw_row_sum}</td>
                      <td className="p-3">{r.dispatch_removed_qty}</td>
                      <td className="p-3">{r.net_po_qty}</td>
                      <td className="p-3">
                        {isAdmin && r.status === "finalized" && (
                          <button
                            onClick={() => handleUnlockRun(r)}
                            className="inline-flex items-center gap-1 rounded bg-amber-100 px-2 py-1 text-xs font-semibold text-amber-800"
                          >
                            <Unlock size={12} /> Unlock
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="rounded-xl bg-white border border-slate-200 p-4">
              <h3 className="font-semibold text-sm mb-2">Recent Audit Trail</h3>
              <ul className="text-xs space-y-1 text-slate-600">
                {logs.map((l) => (
                  <li key={l.id}>
                    <b>{l.action}</b> · {l.actor_email} · {l.details}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </main>

      {/* SNAPSHOT PREVIEW MODAL */}
      {previewSnapshot && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-2xl max-h-[85vh] overflow-auto rounded-2xl bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-lg font-bold">PO Snapshot Preview ({previewSnapshot.action})</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  By <b>{previewSnapshot.actor_email}</b> · Date: <b>{previewSnapshot.run_date}</b> ·{" "}
                  {new Date(previewSnapshot.created_at).toLocaleString("en-IN")} ·{" "}
                  <span className="text-purple-700 font-semibold">{formatTimeLeft(previewSnapshot.expires_at)}</span>
                </p>
              </div>
              <button
                onClick={() => setPreviewSnapshot(null)}
                className="text-xs text-slate-500 hover:text-slate-900 font-semibold"
              >
                Close
              </button>
            </div>
            <div className="grid grid-cols-3 gap-3 text-xs">
              <div className="rounded-lg bg-slate-50 border p-3">
                Row Sum: <b>{previewSnapshot.raw_row_sum}</b>
              </div>
              <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 text-amber-800">
                Dispatch: <b>{previewSnapshot.dispatch_qty}</b>
              </div>
              <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-3 text-emerald-800">
                Net PO: <b>{previewSnapshot.net_po_qty}</b>
              </div>
            </div>
            <div className="max-h-72 overflow-auto border rounded-lg">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 sticky top-0">
                  <tr>
                    <th className="p-2">Item Name</th>
                    <th className="p-2">Raw Qty</th>
                  </tr>
                </thead>
                <tbody>
                  {(previewSnapshot.raw_rows || []).map((r, i) => (
                    <tr key={i} className="border-t">
                      <td className="p-2">{r.itemName}</td>
                      <td className="p-2 font-medium">{r.qty}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setPreviewSnapshot(null)}
                className="rounded-lg border px-4 py-2 text-xs font-semibold"
              >
                Close
              </button>
              <button
                onClick={() => {
                  const target = previewSnapshot;
                  setPreviewSnapshot(null);
                  handleRollbackSnapshot(target);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-purple-600 px-4 py-2 text-xs font-semibold text-white hover:bg-purple-700"
              >
                <RotateCcw size={13} /> Rollback &amp; Restore This Version
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MOVE DISPATCH ITEM TO DEPARTMENT PERMANENTLY MODAL */}
      {movingDispatchItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <form
            onSubmit={handleMoveDispatchPermanent}
            className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl space-y-4"
          >
            <div>
              <h2 className="text-lg font-bold">Move Item from Dispatch (Permanent)</h2>
              <p className="text-xs text-slate-500 mt-1">
                Ye item Dispatch se permanently hat jayega aur selected Department &amp; Category me save ho jayega.
              </p>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600">Item Name</label>
              <input
                disabled
                value={movingDispatchItem.itemName}
                className="mt-1 w-full rounded-lg border bg-slate-50 px-3 py-2 text-sm text-slate-700"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600">Select Department</label>
              <select
                required
                value={movingDispatchItem.department_id}
                onChange={(e) =>
                  setMovingDispatchItem({ ...movingDispatchItem, department_id: e.target.value })
                }
                className="mt-1 w-full rounded-lg border px-3 py-2 text-sm bg-white"
              >
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600">Category (Edit)</label>
                <input
                  required
                  value={movingDispatchItem.category}
                  onChange={(e) =>
                    setMovingDispatchItem({ ...movingDispatchItem, category: e.target.value })
                  }
                  placeholder="e.g. Tea Cake, Brownies"
                  className="mt-1 w-full rounded-lg border px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600">Today&apos;s Qty</label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={movingDispatchItem.qty}
                  onChange={(e) =>
                    setMovingDispatchItem({
                      ...movingDispatchItem,
                      qty: Number(e.target.value) || 0,
                    })
                  }
                  className="mt-1 w-full rounded-lg border px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setMovingDispatchItem(null)}
                className="rounded-lg border px-4 py-2 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                Save &amp; Move Permanently
              </button>
            </div>
          </form>
        </div>
      )}

      {/* EDIT MASTER ITEM MODAL */}
      {editingItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <form
            onSubmit={handleSaveEditedItem}
            className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl space-y-4"
          >
            <h2 className="text-lg font-bold">Edit Mapped Item</h2>
            <div>
              <label className="block text-xs font-medium text-slate-600">Item Name</label>
              <input
                required
                value={editingItem.name}
                onChange={(e) => setEditingItem({ ...editingItem, name: e.target.value })}
                className="mt-1 w-full rounded-lg border px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600">Department (Move)</label>
              <select
                value={editingItem.department_id || ""}
                onChange={(e) =>
                  setEditingItem({ ...editingItem, department_id: e.target.value || null })
                }
                className="mt-1 w-full rounded-lg border px-3 py-2 text-sm"
              >
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600">Category</label>
                <input
                  value={editingItem.category}
                  onChange={(e) => setEditingItem({ ...editingItem, category: e.target.value })}
                  className="mt-1 w-full rounded-lg border px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600">Unit</label>
                <input
                  value={editingItem.unit}
                  onChange={(e) => setEditingItem({ ...editingItem, unit: e.target.value })}
                  className="mt-1 w-full rounded-lg border px-3 py-2 text-sm"
                />
              </div>
            </div>
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={editingItem.is_dispatch}
                onChange={(e) =>
                  setEditingItem({ ...editingItem, is_dispatch: e.target.checked })
                }
              />
              Mark as Dispatch Item
            </label>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingItem(null)}
                className="rounded-lg border px-4 py-2 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white"
              >
                Save Changes
              </button>
            </div>
          </form>
        </div>
      )}

      {/* UNMAPPED ITEM POPUP MODAL */}
      {showUnmappedModal && unmappedRows.length > 0 && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-3xl max-h-[85vh] overflow-auto rounded-2xl bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-bold">New / Unmapped Items ({unmappedRows.length})</h2>
              <button
                onClick={() => setShowUnmappedModal(false)}
                className="text-sm text-slate-500 hover:text-slate-800"
              >
                Close
              </button>
            </div>
            <div className="space-y-4">
              {unmappedRows.map((row) => {
                const fuzzy = findFuzzyMatches(row.itemName, items, 2);
                return (
                  <UnmappedRowCard
                    key={row.itemName}
                    rawRow={row}
                    departments={departments}
                    fuzzy={fuzzy}
                    onSave={(draft) => saveUnmappedItem(row.itemName, draft)}
                  />
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function UserAccessRow({
  user,
  isSuperAdmin,
  onSave,
}: {
  user: Profile;
  isSuperAdmin: boolean;
  onSave: (u: Profile, role: UserRole, tabs: AppTab[]) => void;
}) {
  const [role, setRole] = useState<UserRole>(user.role);
  const [tabs, setTabs] = useState<AppTab[]>(
    user.allowed_tabs && user.allowed_tabs.length
      ? user.allowed_tabs
      : ["dashboard", "import", "export", "catalog", "hampers", "history"]
  );

  return (
    <tr className="border-t align-top">
      <td className="p-3">
        <div className="font-medium text-xs">{user.full_name || user.email}</div>
        <div className="text-[11px] text-slate-500">{user.email}</div>
      </td>
      <td className="p-3">
        <select
          value={role}
          onChange={(e) => setRole(e.target.value as UserRole)}
          className="rounded border px-2 py-1 text-xs bg-white"
        >
          <option value="planner">Planner</option>
          <option value="viewer">Viewer</option>
          <option value="admin">Admin</option>
          {isSuperAdmin && <option value="super_admin">Super Admin</option>}
        </select>
      </td>
      <td className="p-3">
        <div className="flex flex-wrap gap-2">
          {ALL_TABS.map((t) => {
            const checked = tabs.includes(t.id);
            return (
              <label key={t.id} className="flex items-center gap-1 text-[11px]">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() =>
                    setTabs((prev) =>
                      checked ? prev.filter((id) => id !== t.id) : [...prev, t.id]
                    )
                  }
                />
                {t.label}
              </label>
            );
          })}
        </div>
      </td>
      <td className="p-3">
        <button
          onClick={() => onSave(user, role, tabs)}
          className="rounded bg-slate-900 px-3 py-1 text-xs font-semibold text-white"
        >
          Save
        </button>
      </td>
    </tr>
  );
}

function UnmappedRowCard({
  rawRow,
  departments,
  fuzzy,
  onSave,
}: {
  rawRow: RawParsedRow;
  departments: Department[];
  fuzzy: { item: MasterItem; score: number }[];
  onSave: (draft: TempMapping) => void;
}) {
  const [departmentName, setDepartmentName] = useState(departments[0]?.name || "Bakery");
  const [category, setCategory] = useState("Other");
  const [unit, setUnit] = useState("Piece");
  const [isDispatch, setIsDispatch] = useState(false);
  const [savePermanent, setSavePermanent] = useState(true);

  return (
    <div className="rounded-xl border border-slate-200 p-4 bg-slate-50 space-y-3">
      <div className="flex justify-between items-center">
        <div>
          <p className="font-semibold text-sm">{rawRow.itemName}</p>
          <p className="text-xs text-slate-500">Excel Row-Sum Qty: {rawRow.qty}</p>
        </div>
      </div>

      {fuzzy.length > 0 && (
        <div className="text-xs bg-blue-50 border border-blue-200 rounded-lg p-2">
          <span className="font-medium text-blue-800">Fuzzy match suggestion: </span>
          {fuzzy.map((f) => (
            <button
              key={f.item.id}
              onClick={() =>
                onSave({
                  itemName: rawRow.itemName,
                  departmentName,
                  category: f.item.category,
                  unit: f.item.unit,
                  isDispatch: f.item.is_dispatch,
                  savePermanent: false,
                  mappedToExistingName: f.item.name,
                })
              }
              className="ml-2 underline font-semibold text-blue-700"
            >
              Use &quot;{f.item.name}&quot; ({Math.round(f.score * 100)}%)
            </button>
          ))}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
        <select
          value={departmentName}
          onChange={(e) => setDepartmentName(e.target.value)}
          className="rounded border px-2 py-1.5 text-xs bg-white"
        >
          {departments.map((d) => (
            <option key={d.id} value={d.name}>
              {d.name}
            </option>
          ))}
        </select>
        <input
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          placeholder="Category"
          className="rounded border px-2 py-1.5 text-xs bg-white"
        />
        <input
          value={unit}
          onChange={(e) => setUnit(e.target.value)}
          placeholder="Unit"
          className="rounded border px-2 py-1.5 text-xs bg-white"
        />
        <label className="flex items-center gap-1 text-xs">
          <input
            type="checkbox"
            checked={isDispatch}
            onChange={(e) => setIsDispatch(e.target.checked)}
          />
          Dispatch item?
        </label>
      </div>

      <div className="flex items-center justify-between">
        <label className="flex items-center gap-2 text-xs">
          <input
            type="checkbox"
            checked={savePermanent}
            onChange={(e) => setSavePermanent(e.target.checked)}
          />
          Add to Permanent Item List (uncheck for Only Today)
        </label>
        <button
          onClick={() =>
            onSave({
              itemName: rawRow.itemName,
              departmentName,
              category,
              unit,
              isDispatch,
              savePermanent,
            })
          }
          className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white"
        >
          Save Mapping
        </button>
      </div>
    </div>
  );
}
