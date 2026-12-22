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
  Sun,
  Moon,
  Scale,
  Truck,
  ChefHat,
  CalendarDays,
  Box,
  Gift,
  GitBranch,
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
  downloadDispatchTemplate,
  downloadHamperRulesTemplate,
  downloadItemsTemplate,
  exportAllDepartmentsExcel,
  exportDepartmentExcel,
  findFuzzyMatches,
  normalizeName,
  parseDepartmentsExcel,
  parseDispatchItemsExcel,
  parseDistributionExcel,
  parseHamperRulesExcel,
  parseItemsExcel,
  processDistributionRows,
} from "@/lib/excel-engine";

const STORAGE_KEY_PREFIX = "bakery_po_draft_";
const THEME_STORAGE_KEY = "production_planner_theme_v1";

function getInitials(emailOrName?: string | null) {
  if (!emailOrName) return "PP";
  const clean = emailOrName.split("@")[0].replace(/[^a-zA-Z0-9]/g, "");
  return clean.slice(0, 2).toUpperCase() || "PP";
}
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
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const globalUploadRef = useRef<HTMLInputElement | null>(null);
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
  const [dispatchItemForm, setDispatchItemForm] = useState({
    name: "",
    category: "Dispatch",
    unit: "Piece",
  });
  const [dispatchListSearch, setDispatchListSearch] = useState("");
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

  // Load & persist Light / Dark theme preference (default: dark espresso & orange)
  useEffect(() => {
    try {
      const saved = localStorage.getItem(THEME_STORAGE_KEY);
      if (saved === "light" || saved === "dark") {
        setTheme(saved);
        document.documentElement.setAttribute("data-theme", saved);
      } else {
        document.documentElement.setAttribute("data-theme", "dark");
      }
    } catch {
      document.documentElement.setAttribute("data-theme", "dark");
    }
  }, []);

  function toggleTheme(next: "dark" | "light") {
    setTheme(next);
    document.documentElement.setAttribute("data-theme", next);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
  }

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

  async function handleAddDispatchItem(e: React.FormEvent) {
    e.preventDefault();
    const cleanName = dispatchItemForm.name.trim();
    if (!cleanName) return;
    const { error } = await supabase.from("items").upsert(
      {
        name: cleanName,
        department_id: null,
        category: dispatchItemForm.category.trim() || "Dispatch",
        unit: dispatchItemForm.unit.trim() || "Piece",
        is_dispatch: true,
      },
      { onConflict: "name" }
    );
    if (error) {
      alert("Error saving dispatch item: " + error.message);
      return;
    }
    setDispatchItemForm({ name: "", category: "Dispatch", unit: "Piece" });
    setStatusMsg(`Added "${cleanName}" to Dispatch Item List (always excluded from PO).`);
    broadcastActivity("Dispatch List", `Mapped "${cleanName}" to Dispatch`);
    await loadAllData(profile?.id);
  }

  async function handleBulkDispatchItemsImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const rows = await parseDispatchItemsExcel(file);
    if (!rows.length) {
      alert("No valid dispatch item names found in Excel.");
      e.target.value = "";
      return;
    }
    const payload = rows.map((r) => ({
      name: r.name,
      department_id: null,
      category: r.category,
      unit: r.unit,
      is_dispatch: true,
    }));
    const { error } = await supabase.from("items").upsert(payload, { onConflict: "name" });
    if (error) {
      alert("Bulk dispatch import failed: " + error.message);
    } else {
      setStatusMsg(
        `Bulk mapped ${payload.length} item(s) to Dispatch Item List (always available in Dispatch & excluded from PO).`
      );
      broadcastActivity("Bulk Dispatch Import", `Mapped ${payload.length} dispatch item(s)`);
    }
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
      <div className="flex min-h-screen items-center justify-center p-4" style={{ backgroundColor: "var(--bg-canvas)" }}>
        <form
          onSubmit={handleLogin}
          className="w-full max-w-md rounded-2xl p-8 shadow-xl pp-card"
        >
          <div className="flex items-center justify-between mb-6">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl text-white shadow-sm" style={{ backgroundColor: "var(--accent)" }}>
                <GitBranch size={20} />
              </div>
              <div>
                <h1 className="text-xl font-bold tracking-tight" style={{ color: "var(--text-primary)" }}>Production Planner</h1>
                <p className="text-xs font-medium" style={{ color: "var(--text-muted)" }}>Operations &amp; Kitchen POs</p>
              </div>
            </div>
            <div className="inline-flex items-center rounded-full p-1 pp-subtle">
              <button
                type="button"
                onClick={() => toggleTheme("light")}
                title="Light Theme"
                className="rounded-full p-1.5 transition"
                style={{
                  backgroundColor: theme === "light" ? "var(--accent)" : "transparent",
                  color: theme === "light" ? "#ffffff" : "var(--text-muted)",
                }}
              >
                <Sun size={14} />
              </button>
              <button
                type="button"
                onClick={() => toggleTheme("dark")}
                title="Dark Theme"
                className="rounded-full p-1.5 transition"
                style={{
                  backgroundColor: theme === "dark" ? "var(--accent)" : "transparent",
                  color: theme === "dark" ? "#ffffff" : "var(--text-muted)",
                }}
              >
                <Moon size={14} />
              </button>
            </div>
          </div>
          {authError && (
            <div className="mb-4 rounded-lg bg-red-500/15 border border-red-500/30 p-3 text-sm text-red-400">
              {authError}
            </div>
          )}
          <div className="space-y-4">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--text-secondary)" }}>Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1.5 w-full rounded-xl px-3.5 py-2.5 text-sm pp-input"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--text-secondary)" }}>Password</label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1.5 w-full rounded-xl px-3.5 py-2.5 text-sm pp-input"
              />
            </div>
            <button
              type="submit"
              className="w-full rounded-xl py-2.5 text-sm font-bold pp-btn-primary shadow-sm"
            >
              Sign In
            </button>
          </div>
        </form>
      </div>
    );
  }

  const navGroups: {
    title: string;
    items: { id: AppTab; label: string; icon: React.ReactNode; adminOnly?: boolean }[];
  }[] = [
    {
      title: "OPERATIONS",
      items: [
        { id: "dashboard", label: "Dashboard", icon: <LayoutDashboard size={18} /> },
        { id: "import", label: "Daily Import", icon: <Upload size={18} /> },
        { id: "export", label: "PO Export", icon: <FileSpreadsheet size={18} /> },
      ],
    },
    {
      title: "MASTER DATA",
      items: [
        { id: "catalog", label: "Master Catalog", icon: <Database size={18} /> },
        { id: "dispatch", label: "Dispatch Item List", icon: <Truck size={18} /> },
        { id: "hampers", label: "Hamper Rules", icon: <GitMerge size={18} /> },
      ],
    },
    {
      title: "SYSTEM",
      items: [
        { id: "departments", label: "Departments", icon: <Layers size={18} />, adminOnly: true },
        { id: "users", label: "Users & Access", icon: <Users size={18} />, adminOnly: true },
        { id: "history", label: "History & Logs", icon: <History size={18} /> },
      ],
    },
  ];

  const isTabAllowed = (n: { id: AppTab; adminOnly?: boolean }) => {
    if (isSuperAdmin) return true;
    if (n.adminOnly && !isAdmin) return false;
    if (profile?.allowed_tabs && profile.allowed_tabs.length > 0) {
      return profile.allowed_tabs.includes(n.id);
    }
    return true;
  };

  const tabMeta: Record<AppTab, { title: string; subtitle: string }> = {
    dashboard: { title: "Dashboard", subtitle: "Production plan overview & live monitoring" },
    import: { title: "Daily Import", subtitle: "Upload distribution Excel & reconcile totals" },
    export: { title: "PO Export", subtitle: "Department-wise PO preview & Excel downloads" },
    catalog: { title: "Master Catalog", subtitle: "Manage items, departments & dispatch mapping" },
    dispatch: { title: "Dispatch Item List", subtitle: "Bulk-mapped items always kept in Dispatch & excluded from PO" },
    hampers: { title: "Hamper Rules", subtitle: "Auto-expand combo hampers into kitchen items" },
    departments: { title: "Departments", subtitle: "Configure bakery & production departments" },
    users: { title: "Users & Access", subtitle: "Manage team roles & tab permissions" },
    history: { title: "History & Logs", subtitle: "Finalized POs, 24h vault & audit trail" },
  };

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
<div className="flex h-screen overflow-hidden" style={{ backgroundColor: "var(--bg-canvas)", color: "var(--text-primary)" }}>
      {/* Hidden Global Upload Input (accessible from top bar on any tab) */}
      <input
        ref={globalUploadRef}
        type="file"
        accept=".xlsx,.xls"
        onChange={handleFileUpload}
        className="hidden"
      />

      {/* Sidebar (Deep Espresso Brown & Vivid Orange) */}
      <aside
        className="w-64 shrink-0 flex flex-col border-r"
        style={{
          backgroundColor: "var(--bg-sidebar)",
          borderColor: "var(--border-color)",
        }}
      >
        {/* Brand Header */}
        <div className="px-5 py-5 border-b flex items-center gap-3" style={{ borderColor: "var(--border-color)" }}>
          <div
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border"
            style={{
              backgroundColor: "var(--accent-soft)",
              borderColor: "var(--border-banner)",
              color: "var(--accent)",
            }}
          >
            <GitBranch size={20} />
          </div>
          <div className="min-w-0">
            <h2 className="text-[15px] font-bold leading-tight truncate" style={{ color: "var(--text-primary)" }}>
              Production Planner
            </h2>
            <p className="text-[11px] font-medium truncate mt-0.5" style={{ color: "var(--text-muted)" }}>
              Operations &amp; Kitchen POs
            </p>
          </div>
        </div>

        {/* Grouped Navigation */}
        <nav className="flex-1 px-3 py-4 space-y-5 overflow-y-auto">
          {navGroups.map((group) => {
            const visibleItems = group.items.filter(isTabAllowed);
            if (!visibleItems.length) return null;
            return (
              <div key={group.title} className="space-y-1">
                <p
                  className="px-3 pb-1 text-[10px] font-bold uppercase tracking-[0.12em]"
                  style={{ color: "var(--text-section)" }}
                >
                  {group.title}
                </p>
                {visibleItems.map((n) => {
                  const active = tab === n.id;
                  return (
                    <button
                      key={n.id}
                      onClick={() => setTab(n.id)}
                      className="w-full flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-bold transition-all"
                      style={{
                        backgroundColor: active ? "var(--accent)" : "transparent",
                        color: active ? "#ffffff" : "var(--text-secondary)",
                        boxShadow: active ? "0 4px 14px rgba(234, 111, 23, 0.28)" : "none",
                      }}
                    >
                      <span className="shrink-0">{n.icon}</span>
                      <span className="truncate">{n.label}</span>
                    </button>
                  );
                })}
              </div>
            );
          })}
        </nav>

        {/* Bottom User Profile Card + Logout */}
        <div className="p-3 border-t border-[var(--border-color)] space-y-2" style={{ borderColor: "var(--border-color)" }}>
          <div className="flex items-center gap-3 rounded-xl px-2.5 py-2">
            <div
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold border"
              style={{
                backgroundColor: "var(--bg-subtle)",
                borderColor: "var(--border-color)",
                color: "var(--text-primary)",
              }}
            >
              {getInitials(profile?.full_name || sessionEmail)}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold truncate" style={{ color: "var(--text-primary)" }}>
                {sessionEmail}
              </p>
              <span
                className="inline-block mt-0.5 rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide"
                style={{
                  backgroundColor: "var(--bg-subtle)",
                  color: "var(--text-secondary)",
                }}
              >
                {profile?.role || "planner"}
              </span>
            </div>
          </div>
          <button
            onClick={handleLogout}
            className="w-full flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-bold transition-colors hover:bg-red-500/10"
            style={{ color: "var(--text-secondary)" }}
          >
            <LogOut size={16} /> Logout
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Sticky Top Header Bar */}
        <header
          className="sticky top-0 z-30 flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-b"
          style={{
            backgroundColor: "var(--bg-header)",
            borderColor: "var(--border-color)",
          }}
        >
          <div>
            <h1 className="text-xl font-bold tracking-tight" style={{ color: "var(--text-primary)" }}>
              {tabMeta[tab].title}
            </h1>
            <p className="text-xs font-medium mt-0.5" style={{ color: "var(--text-muted)" }}>
              {tabMeta[tab].subtitle}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {/* Date Picker Pill */}
            <div
              className="inline-flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-bold border"
              style={{
                backgroundColor: "var(--bg-card)",
                borderColor: "var(--border-color)",
                color: "var(--text-primary)",
              }}
            >
              <CalendarDays size={14} style={{ color: "var(--text-muted)" }} />
              <input
                type="date"
                value={runDate}
                onChange={(e) => setRunDate(e.target.value)}
                className="bg-transparent text-xs font-bold outline-none cursor-pointer"
                style={{ color: "var(--text-primary)" }}
              />
            </div>

            {/* Live Status Pill */}
            <span
              className="inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold border"
              style={{
                backgroundColor: "var(--live-bg)",
                borderColor: "var(--live-border)",
                color: "var(--live-text)",
              }}
            >
              <span
                className={`h-2 w-2 rounded-full ${liveConnected ? "animate-pulse" : ""}`}
                style={{ backgroundColor: liveConnected ? "#10b981" : "#94a3b8" }}
              />
              {liveUsers.length || 1} Live
            </span>

            {/* Light / Dark Theme Toggle Switch */}
            <div
              className="inline-flex items-center rounded-xl p-1 border"
              style={{
                backgroundColor: "var(--bg-card)",
                borderColor: "var(--border-color)",
              }}
              role="group"
              aria-label="Theme Switcher"
            >
              <button
                type="button"
                onClick={() => toggleTheme("light")}
                title="Switch to Light Theme"
                className="rounded-lg p-1.5 transition"
                style={{
                  backgroundColor: theme === "light" ? "var(--accent)" : "transparent",
                  color: theme === "light" ? "#ffffff" : "var(--text-muted)",
                }}
              >
                <Sun size={14} />
              </button>
              <button
                type="button"
                onClick={() => toggleTheme("dark")}
                title="Switch to Dark Theme"
                className="rounded-lg p-1.5 transition"
                style={{
                  backgroundColor: theme === "dark" ? "var(--accent)" : "transparent",
                  color: theme === "dark" ? "#ffffff" : "var(--text-muted)",
                }}
              >
                <Moon size={14} />
              </button>
            </div>

            {/* Primary Upload Button */}
            {!isViewer && (
              <button
                type="button"
                onClick={() => {
                  globalUploadRef.current?.click();
                }}
                className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold pp-btn-primary shadow-sm"
              >
                <Plus size={14} /> Upload Excel
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 p-6 overflow-auto space-y-5">
          {statusMsg && (
            <div
              className="rounded-xl px-4 py-2.5 text-sm font-semibold border flex items-center justify-between"
              style={{
                backgroundColor: "var(--live-bg)",
                borderColor: "var(--live-border)",
                color: "var(--live-text)",
              }}
            >
              <span>{statusMsg}</span>
              <button
                onClick={() => setStatusMsg("")}
                className="text-xs opacity-75 hover:opacity-100 ml-3 font-bold"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* DASHBOARD */}
          {tab === "dashboard" && (
            <div className="space-y-5">
              {/* Row 1: 4 Icon-Badged KPI Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                <div className="rounded-2xl p-5 pp-card flex items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold" style={{ color: "var(--text-secondary)" }}>
                      Excel Row-Sum Total
                    </p>
                    <p className="text-3xl font-extrabold mt-2 tabular-nums tracking-tight" style={{ color: "var(--text-primary)" }}>
                      {result?.rawRowSum ?? 0}
                    </p>
                    <p className="text-[11px] font-medium mt-1.5" style={{ color: "var(--text-muted)" }}>
                      Total source quantity
                    </p>
                  </div>
                  <div
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border"
                    style={{
                      backgroundColor: "var(--accent-soft)",
                      borderColor: "var(--border-banner)",
                      color: "var(--accent-text)",
                    }}
                  >
                    <FileSpreadsheet size={18} />
                  </div>
                </div>

                <div className="rounded-2xl p-5 pp-card flex items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold" style={{ color: "var(--text-secondary)" }}>
                      Dispatch Dept Total
                    </p>
                    <p className="text-3xl font-extrabold mt-2 tabular-nums tracking-tight text-amber-400">
                      {result?.dispatchRemovedQty ?? 0}
                    </p>
                    <p className="text-[11px] font-medium mt-1.5" style={{ color: "var(--text-muted)" }}>
                      Items to move / dispatch
                    </p>
                  </div>
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border bg-amber-500/15 border-amber-500/30 text-amber-400">
                    <Truck size={18} />
                  </div>
                </div>

                <div className="rounded-2xl p-5 pp-card flex items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold" style={{ color: "var(--text-secondary)" }}>
                      Net Kitchen PO Qty
                    </p>
                    <p className="text-3xl font-extrabold mt-2 tabular-nums tracking-tight" style={{ color: "var(--accent)" }}>
                      {result?.netPoQty ?? 0}
                    </p>
                    <p className="text-[11px] font-medium mt-1.5" style={{ color: "var(--text-muted)" }}>
                      Net PO quantity
                    </p>
                  </div>
                  <div
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border"
                    style={{
                      backgroundColor: "var(--accent-soft)",
                      borderColor: "var(--border-banner)",
                      color: "var(--accent-text)",
                    }}
                  >
                    <ChefHat size={18} />
                  </div>
                </div>

                <div className="rounded-2xl p-5 pp-card flex items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold" style={{ color: "var(--text-secondary)" }}>
                      Reconciliation Status
                    </p>
                    <p className="text-xl font-extrabold mt-2.5 tracking-tight" style={{ color: "var(--text-primary)" }}>
                      {!result
                        ? "Upload a sheet"
                        : result.isBalanced
                        ? "✅ Balanced"
                        : "⚠️ Mismatch"}
                    </p>
                    <p className="text-[11px] font-medium mt-1.5" style={{ color: "var(--text-muted)" }}>
                      {!result ? "Pending daily import" : `Run date: ${runDate}`}
                    </p>
                  </div>
                  <div
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border"
                    style={{
                      backgroundColor: "var(--bg-subtle)",
                      borderColor: "var(--border-color)",
                      color: "var(--text-secondary)",
                    }}
                  >
                    <Scale size={18} />
                  </div>
                </div>
              </div>

              {/* Row 2: 4 Compact Clickable Quick-Count Stat Pills */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <button
                  onClick={() => isAdmin && setTab("departments")}
                  className="rounded-xl px-4 py-3.5 pp-card flex items-center gap-3 text-left transition hover:opacity-90"
                >
                  <Layers size={16} style={{ color: "var(--text-muted)" }} />
                  <span className="text-xs font-semibold" style={{ color: "var(--text-secondary)" }}>
                    Departments:{" "}
                    <b className="font-extrabold tabular-nums" style={{ color: "var(--text-primary)" }}>
                      {departments.length}
                    </b>
                  </span>
                </button>
                <button
                  onClick={() => setTab("catalog")}
                  className="rounded-xl px-4 py-3.5 pp-card flex items-center gap-3 text-left transition hover:opacity-90"
                >
                  <Box size={16} style={{ color: "var(--text-muted)" }} />
                  <span className="text-xs font-semibold" style={{ color: "var(--text-secondary)" }}>
                    Master Items:{" "}
                    <b className="font-extrabold tabular-nums" style={{ color: "var(--text-primary)" }}>
                      {items.length}
                    </b>
                  </span>
                </button>
                <button
                  onClick={() => setTab("dispatch")}
                  className="rounded-xl px-4 py-3.5 pp-card flex items-center gap-3 text-left transition hover:opacity-90"
                >
                  <Truck size={16} style={{ color: "var(--text-muted)" }} />
                  <span className="text-xs font-semibold" style={{ color: "var(--text-secondary)" }}>
                    Dispatch Items:{" "}
                    <b className="font-extrabold tabular-nums" style={{ color: "var(--text-primary)" }}>
                      {items.filter((i) => i.is_dispatch).length}
                    </b>
                  </span>
                </button>
                <button
                  onClick={() => setTab("hampers")}
                  className="rounded-xl px-4 py-3.5 pp-card flex items-center gap-3 text-left transition hover:opacity-90"
                >
                  <Gift size={16} style={{ color: "var(--text-muted)" }} />
                  <span className="text-xs font-semibold" style={{ color: "var(--text-secondary)" }}>
                    Hamper Rules:{" "}
                    <b className="font-extrabold tabular-nums" style={{ color: "var(--text-primary)" }}>
                      {hamperRules.length}
                    </b>
                  </span>
                </button>
              </div>

              {/* Row 3: Actionable Empty-State Upload Banner (or Quick Ready Banner when loaded) */}
              {!result ? (
                <div className="rounded-2xl p-8 text-center pp-banner space-y-4">
                  <div>
                    <h3 className="text-lg font-extrabold tracking-tight" style={{ color: "var(--text-primary)" }}>
                      No Distribution Plan Uploaded for Today
                    </h3>
                    <p className="text-xs font-medium mt-1.5" style={{ color: "var(--text-secondary)" }}>
                      Upload today&apos;s distribution plan Excel file to generate kitchen production orders and dispatch listings.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-3">
                    {!isViewer && (
                      <button
                        type="button"
                        onClick={() => globalUploadRef.current?.click()}
                        className="inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-xs font-bold pp-btn-primary shadow-sm"
                      >
                        <Upload size={15} /> Upload Today&apos;s Distribution Plan (.xlsx)
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={downloadItemsTemplate}
                      className="inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold pp-btn-secondary"
                    >
                      <Download size={15} /> Download Template
                    </button>
                  </div>
                </div>
              ) : (
                <div className="rounded-2xl p-5 pp-banner flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <h3 className="text-sm font-extrabold" style={{ color: "var(--text-primary)" }}>
                      Distribution Plan Loaded ({rawRows.length} items) — {runDate}
                    </h3>
                    <p className="text-xs mt-0.5" style={{ color: "var(--text-secondary)" }}>
                      Status:{" "}
                      <b>{result.isBalanced ? "Balanced & Ready to Export" : "Reconciliation Mismatch"}</b>
                      {unmappedRows.length > 0 ? ` · ${unmappedRows.length} unmapped item(s) pending` : ""}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      onClick={() => setTab("import")}
                      className="rounded-xl px-4 py-2 text-xs font-bold pp-btn-secondary"
                    >
                      Review Import
                    </button>
                    <button
                      onClick={() => setTab("export")}
                      className="rounded-xl px-4 py-2 text-xs font-bold pp-btn-primary"
                    >
                      Open PO Export
                    </button>
                  </div>
                </div>
              )}

              {/* Row 4: Live Team Workspace & Live Activity Feed */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="rounded-2xl p-5 pp-card">
                  <div className="flex items-center justify-between mb-4">
                    <h3 className="font-extrabold flex items-center gap-2 text-sm" style={{ color: "var(--text-primary)" }}>
                      Live Team Workspace
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold" style={{ color: "var(--accent-text)" }}>
                        <span className="h-2 w-2 rounded-full animate-pulse" style={{ backgroundColor: "var(--accent)" }} />
                        {liveUsers.length || 1} Online
                      </span>
                    </h3>
                    {isSuperAdmin && (
                      <span
                        className="rounded-lg px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider border"
                        style={{
                          backgroundColor: "var(--bg-subtle)",
                          borderColor: "var(--border-color)",
                          color: "var(--text-secondary)",
                        }}
                      >
                        Super Admin Monitor
                      </span>
                    )}
                  </div>
                  <div className="space-y-2.5 max-h-64 overflow-auto">
                    {liveUsers.map((u) => (
                      <div
                        key={u.email}
                        className="rounded-xl p-3.5 text-xs pp-subtle space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <div
                              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[11px] font-bold border"
                              style={{
                                backgroundColor: "var(--bg-card)",
                                borderColor: "var(--border-color)",
                                color: "var(--text-primary)",
                              }}
                            >
                              {getInitials(u.email)}
                            </div>
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-bold truncate" style={{ color: "var(--text-primary)" }}>
                                  {u.email}
                                </span>
                                <span
                                  className="rounded px-1.5 py-0.5 text-[10px] font-bold uppercase"
                                  style={{
                                    backgroundColor: "var(--bg-card)",
                                    color: "var(--text-secondary)",
                                  }}
                                >
                                  {u.role}
                                </span>
                              </div>
                              <p className="text-[11px] mt-0.5" style={{ color: "var(--text-muted)" }}>
                                Tab: <b className="uppercase">{u.tab}</b> · {u.updatedAt}
                              </p>
                            </div>
                          </div>
                          <span className="text-[11px] font-medium shrink-0" style={{ color: "var(--text-secondary)" }}>
                            Last: {u.lastAction}
                          </span>
                        </div>
                        {(u.rawRowSum ?? 0) > 0 && (
                          <div className="flex flex-wrap gap-3 pt-1 text-[11px] tabular-nums" style={{ color: "var(--text-secondary)" }}>
                            <span>Row Sum: <b>{u.rawRowSum}</b></span>
                            <span className="text-amber-400">Dispatch: <b>{u.dispatchQty}</b></span>
                            <span style={{ color: "var(--accent-text)" }}>Net PO: <b>{u.netPoQty}</b></span>
                            <span className={u.isBalanced ? "text-emerald-400 font-bold" : "text-red-400 font-bold"}>
                              {u.isBalanced ? "✅ Balanced" : "⚠️ Mismatch"}
                            </span>
                          </div>
                        )}
                      </div>
                    ))}
                    {liveUsers.length === 0 && (
                      <div className="rounded-xl p-3.5 text-xs pp-subtle flex items-center gap-3">
                        <div className="flex h-8 w-8 items-center justify-center rounded-full text-[11px] font-bold pp-card">
                          {getInitials(sessionEmail)}
                        </div>
                        <div>
                          <p className="font-bold" style={{ color: "var(--text-primary)" }}>{sessionEmail}</p>
                          <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>Connecting to live workspace...</p>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                <div className="rounded-2xl p-5 pp-card flex flex-col">
                  <div className="flex items-center justify-between mb-4">
                    <h3 className="font-extrabold text-sm" style={{ color: "var(--text-primary)" }}>
                      Live Activity Feed
                    </h3>
                    <span
                      className="inline-flex items-center gap-1.5 text-xs font-bold"
                      style={{ color: "var(--accent-text)" }}
                    >
                      <Activity size={14} /> Real-Time Feed
                    </span>
                  </div>
                  <div className="space-y-2 max-h-64 overflow-auto flex-1">
                    {liveFeed.map((ev) => (
                      <div key={ev.id} className="rounded-xl px-3.5 py-2.5 text-xs pp-subtle">
                        <div className="flex items-center justify-between text-[11px]" style={{ color: "var(--text-muted)" }}>
                          <span className="font-bold" style={{ color: "var(--text-primary)" }}>
                            {ev.actor} <span className="uppercase text-[10px]">({ev.role})</span>
                          </span>
                          <span className="tabular-nums">{ev.time}</span>
                        </div>
                        <p className="mt-0.5" style={{ color: "var(--text-secondary)" }}>
                          <b style={{ color: "var(--accent-text)" }}>{ev.action}:</b> {ev.details}
                        </p>
                      </div>
                    ))}
                    {liveFeed.length === 0 && (
                      <div className="flex flex-col items-center justify-center py-8 text-center">
                        <div
                          className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border"
                          style={{
                            backgroundColor: "var(--bg-subtle)",
                            borderColor: "var(--border-color)",
                            color: "var(--text-muted)",
                          }}
                        >
                          <Radio size={20} />
                        </div>
                        <p className="text-xs font-medium max-w-xs" style={{ color: "var(--text-muted)" }}>
                          No recent activity. Actions taken by operators will appear here in real time.
                        </p>
                      </div>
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
              <div className="rounded-xl border-2 border-dashed border-slate-300 pp-card p-8 text-center">
                <input
                  type="file"
                  accept=".xlsx,.xls"
                  onChange={handleFileUpload}
                  className="hidden"
                  id="excel-upload"
                />
                <label
                  htmlFor="excel-upload"
                  className="inline-flex cursor-pointer items-center gap-2 rounded-lg pp-btn-primary px-5 py-2.5 text-sm font-bold"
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
                    className="inline-flex items-center gap-2 rounded-lg pp-btn-primary px-4 py-2 text-xs font-bold disabled:opacity-40"
                  >
                    <CheckCircle2 size={14} /> Finalize & Lock PO
                  </button>
                </div>

                {result.hamperLogs.length > 0 && (
                  <div className="rounded-xl pp-card p-4">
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

                <div className="rounded-xl pp-card p-4">
                  <h3 className="font-semibold text-sm mb-2">
                    Dispatch Department Items ({result.dispatchLines.length} items ·{" "}
                    {result.dispatchRemovedQty} qty)
                  </h3>
                  <p className="text-xs text-slate-500 mb-2">
                    To edit quantities or permanently move a dispatch item into a department PO, open the <b>Dispatch</b> tab inside <b>PO Export</b>.
                  </p>
                  <div className="max-h-48 overflow-auto">
                    <table className="w-full text-xs text-left pp-table">
                      <thead className="">
                        <tr>
                          <th className="p-2">Item</th>
                          <th className="p-2">Category</th>
                          <th className="p-2">Removed Qty</th>
                        </tr>
                      </thead>
                      <tbody>
                        {result.dispatchLines.map((l, i) => (
                          <tr key={i} className="border-t border-[var(--border-color)]">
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
                className="inline-flex items-center gap-2 rounded-lg pp-btn-primary px-4 py-2 text-xs font-bold disabled:opacity-40"
              >
                <Download size={14} /> Download Selected POs ({selectedExportDepts.length})
              </button>
            </div>

            {/* Saved Download Selection Checkboxes */}
            <div className="rounded-xl pp-card p-3 flex flex-wrap items-center gap-4">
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
                <div key={dt.name} className="rounded-xl pp-card p-4">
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
                      ? "bg-[var(--accent)] text-white border-[var(--accent)]"
                      : "pp-btn-secondary"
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

            <div className="rounded-xl pp-card p-4 overflow-auto">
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
                <table className="w-full text-sm text-left pp-table">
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
                      <tr key={l.itemName} className="border-t border-[var(--border-color)]">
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
                            className="w-24 rounded px-2 py-1 text-xs pp-input"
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
                <table className="w-full text-sm text-left pp-table">
                  <thead className="">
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
                        <tr key={i} className="border-t border-[var(--border-color)]">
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
                className="grid grid-cols-1 md:grid-cols-6 gap-2 rounded-xl pp-card p-4"
              >
                <input
                  placeholder="Item Name"
                  required
                  value={itemForm.name}
                  onChange={(e) => setItemForm({ ...itemForm, name: e.target.value })}
                  className="md:col-span-2 rounded-lg px-3 py-2 text-sm pp-input"
                />
                <select
                  value={itemForm.department_id}
                  onChange={(e) => setItemForm({ ...itemForm, department_id: e.target.value })}
                  className="rounded-lg px-3 py-2 text-sm pp-input"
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
                  className="rounded-lg px-3 py-2 text-sm pp-input"
                />
                <input
                  placeholder="Unit"
                  value={itemForm.unit}
                  onChange={(e) => setItemForm({ ...itemForm, unit: e.target.value })}
                  className="rounded-lg px-3 py-2 text-sm pp-input"
                />
                <button
                  type="submit"
                  className="inline-flex items-center justify-center gap-1 rounded-lg pp-btn-primary px-3 py-2 text-sm font-bold"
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
            <div className="rounded-xl pp-card overflow-auto">
              <table className="w-full text-sm text-left pp-table">
                <thead className="">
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
                    <tr key={it.id} className="border-t border-[var(--border-color)]">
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

        {/* DISPATCH ITEM LIST */}
        {tab === "dispatch" && (() => {
          const allDispatchItems = items.filter((it) => it.is_dispatch);
          const q = dispatchListSearch.trim().toLowerCase();
          const filteredDispatch = q
            ? allDispatchItems.filter(
                (it) =>
                  it.name.toLowerCase().includes(q) ||
                  it.category.toLowerCase().includes(q)
              )
            : allDispatchItems;
          const distQtyByNorm = new Map<string, number>();
          for (const r of rawRows) {
            distQtyByNorm.set(
              normalizeName(r.itemName),
              (distQtyByNorm.get(normalizeName(r.itemName)) || 0) + r.qty
            );
          }

          return (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h1 className="text-2xl font-bold">Dispatch Item List (Always Excluded from PO)</h1>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Yahan mapped sabhi items hamesha <b>Dispatch</b> mein rahenge aur Kitchen PO mein nahi aayenge.
                  </p>
                </div>
                {!isViewer && (
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={downloadDispatchTemplate}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      <Download size={14} /> Download Template
                    </button>
                    <input
                      type="file"
                      accept=".xlsx,.xls"
                      id="bulk-dispatch-upload"
                      onChange={handleBulkDispatchItemsImport}
                      className="hidden"
                    />
                    <label
                      htmlFor="bulk-dispatch-upload"
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-2 text-xs font-semibold text-white hover:bg-amber-700"
                    >
                      <Upload size={14} /> Bulk Upload Dispatch Excel
                    </label>
                  </div>
                )}
              </div>

              {/* Totals Summary: Distribution vs Dispatch vs Others in PO */}
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <div className="rounded-xl pp-card p-4">
                  <p className="text-xs font-semibold text-slate-500">Mapped Dispatch Items</p>
                  <p className="text-2xl font-extrabold mt-1 tabular-nums">{allDispatchItems.length}</p>
                  <p className="text-[11px] text-slate-400 mt-0.5">Always in Dispatch</p>
                </div>
                <div className="rounded-xl pp-card p-4">
                  <p className="text-xs font-semibold text-slate-500">Distribution Total Qty</p>
                  <p className="text-2xl font-extrabold mt-1 tabular-nums">{result?.rawRowSum ?? 0}</p>
                  <p className="text-[11px] text-slate-400 mt-0.5">From uploaded sheet</p>
                </div>
                <div className="rounded-xl bg-amber-50 border border-amber-200 p-4">
                  <p className="text-xs font-semibold text-amber-800">Dispatch Qty (from Dist.)</p>
                  <p className="text-2xl font-extrabold mt-1 tabular-nums text-amber-900">
                    {result?.dispatchRemovedQty ?? 0}
                  </p>
                  <p className="text-[11px] text-amber-700 mt-0.5">
                    {result?.dispatchLines.length ?? 0} active item(s) · Not in PO
                  </p>
                </div>
                <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-4">
                  <p className="text-xs font-semibold text-emerald-800">Others Available in PO</p>
                  <p className="text-2xl font-extrabold mt-1 tabular-nums text-emerald-900">
                    {result?.netPoQty ?? 0}
                  </p>
                  <p className="text-[11px] text-emerald-700 mt-0.5">
                    {result?.poLines.length ?? 0} PO item(s)
                  </p>
                </div>
              </div>

              {/* Add Single Dispatch Item */}
              {!isViewer && (
                <form
                  onSubmit={handleAddDispatchItem}
                  className="grid grid-cols-1 md:grid-cols-5 gap-2 rounded-xl pp-card p-4"
                >
                  <input
                    placeholder="Dispatch Item Name"
                    required
                    value={dispatchItemForm.name}
                    onChange={(e) =>
                      setDispatchItemForm({ ...dispatchItemForm, name: e.target.value })
                    }
                    className="md:col-span-2 rounded-lg px-3 py-2 text-sm pp-input"
                  />
                  <input
                    placeholder="Category (e.g. Hamper Items)"
                    value={dispatchItemForm.category}
                    onChange={(e) =>
                      setDispatchItemForm({ ...dispatchItemForm, category: e.target.value })
                    }
                    className="rounded-lg px-3 py-2 text-sm pp-input"
                  />
                  <input
                    placeholder="Unit (e.g. Piece)"
                    value={dispatchItemForm.unit}
                    onChange={(e) =>
                      setDispatchItemForm({ ...dispatchItemForm, unit: e.target.value })
                    }
                    className="rounded-lg px-3 py-2 text-sm pp-input"
                  />
                  <button
                    type="submit"
                    className="inline-flex items-center justify-center gap-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white px-3 py-2 text-sm font-bold"
                  >
                    <Plus size={16} /> Add to Dispatch
                  </button>
                </form>
              )}

              {/* Search Bar */}
              <div className="flex items-center justify-between gap-3">
                <input
                  type="text"
                  placeholder="Search dispatch items by name or category..."
                  value={dispatchListSearch}
                  onChange={(e) => setDispatchListSearch(e.target.value)}
                  className="w-full max-w-md rounded-lg px-3 py-2 text-sm pp-input"
                />
                <span className="text-xs font-semibold text-slate-500 whitespace-nowrap">
                  Showing {filteredDispatch.length} of {allDispatchItems.length}
                </span>
              </div>

              {/* Dispatch Item List Table */}
              <div className="rounded-xl pp-card overflow-auto">
                <table className="w-full text-sm text-left pp-table">
                  <thead className="bg-amber-50">
                    <tr>
                      <th className="p-3">Item Name</th>
                      <th className="p-3">Category</th>
                      <th className="p-3">Unit</th>
                      <th className="p-3">Today&apos;s Dist. Qty</th>
                      <th className="p-3">PO Status</th>
                      <th className="p-3">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredDispatch.map((it) => {
                      const todayQty = distQtyByNorm.get(normalizeName(it.name)) ?? 0;
                      return (
                        <tr key={it.id} className="border-t border-[var(--border-color)]">
                          <td className="p-3 font-medium">{it.name}</td>
                          <td className="p-3">{it.category}</td>
                          <td className="p-3">{it.unit}</td>
                          <td className="p-3 font-bold tabular-nums text-amber-700">
                            {todayQty > 0 ? todayQty : "-"}
                          </td>
                          <td className="p-3">
                            <span className="rounded bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-800">
                              Always Dispatch (Not in PO)
                            </span>
                          </td>
                          <td className="p-3 flex items-center gap-2">
                            {!isViewer && (
                              <button
                                onClick={() => setEditingItem({ ...it })}
                                className="text-blue-600 hover:text-blue-800"
                                title="Edit item"
                              >
                                <Pencil size={15} />
                              </button>
                            )}
                            {!isViewer && (
                              <button
                                onClick={() =>
                                  setMovingDispatchItem({
                                    itemName: it.name,
                                    department_id: it.department_id || departments[0]?.id || "",
                                    category: it.category || "Other",
                                    unit: it.unit || "Piece",
                                    qty: todayQty,
                                  })
                                }
                                className="rounded bg-emerald-100 px-2 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-200"
                              >
                                Move to PO Dept
                              </button>
                            )}
                            {isAdmin && (
                              <button
                                onClick={() => deleteItem(it.id)}
                                className="text-red-500 hover:text-red-700"
                                title="Delete item"
                              >
                                <Trash2 size={15} />
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                    {filteredDispatch.length === 0 && (
                      <tr>
                        <td colSpan={6} className="p-6 text-center text-slate-400 text-xs">
                          No mapped dispatch items yet. Upload an Excel sheet or add items above.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          );
        })()}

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
                className="grid grid-cols-1 md:grid-cols-5 gap-2 rounded-xl pp-card p-4"
              >
                <select
                  required
                  value={hamperForm.parent_item_id}
                  onChange={(e) => setHamperForm({ ...hamperForm, parent_item_id: e.target.value })}
                  className="rounded-lg px-3 py-2 text-sm pp-input"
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
                  className="rounded-lg px-3 py-2 text-sm pp-input"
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
                  className="rounded-lg px-3 py-2 text-sm pp-input"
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
                  className="rounded-lg pp-btn-primary px-3 py-2 text-sm font-bold"
                >
                  Add Rule
                </button>
              </form>
            )}
            <div className="rounded-xl pp-card overflow-auto">
              <table className="w-full text-sm text-left pp-table">
                <thead className="">
                  <tr>
                    <th className="p-3">Hamper (Parent)</th>
                    <th className="p-3">Inside Item (Component)</th>
                    <th className="p-3">Qty / Hamper</th>
                    <th className="p-3">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {hamperRules.map((r) => (
                    <tr key={r.id} className="border-t border-[var(--border-color)]">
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
                className="flex-1 rounded-lg px-3 py-2 text-sm pp-input"
              />
              <button
                type="submit"
                className="rounded-lg pp-btn-primary px-4 py-2 text-sm font-bold"
              >
                Add
              </button>
            </form>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {departments.map((d) => (
                <div key={d.id} className="rounded-xl pp-card p-4 font-medium">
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
              className="rounded-xl pp-card p-5 space-y-4"
            >
              <h3 className="font-semibold text-sm">Create New User</h3>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <input
                  required
                  type="text"
                  placeholder="Full Name"
                  value={newUserForm.full_name}
                  onChange={(e) => setNewUserForm({ ...newUserForm, full_name: e.target.value })}
                  className="rounded-lg px-3 py-2 text-sm pp-input"
                />
                <input
                  required
                  type="email"
                  placeholder="Email"
                  value={newUserForm.email}
                  onChange={(e) => setNewUserForm({ ...newUserForm, email: e.target.value })}
                  className="rounded-lg px-3 py-2 text-sm pp-input"
                />
                <input
                  required
                  type="password"
                  placeholder="Password (min 6 chars)"
                  value={newUserForm.password}
                  onChange={(e) => setNewUserForm({ ...newUserForm, password: e.target.value })}
                  className="rounded-lg px-3 py-2 text-sm pp-input"
                />
                <select
                  value={newUserForm.role}
                  onChange={(e) =>
                    setNewUserForm({ ...newUserForm, role: e.target.value as UserRole })
                  }
                  className="rounded-lg px-3 py-2 text-sm pp-input"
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
                className="rounded-lg pp-btn-primary px-4 py-2 text-xs font-bold"
              >
                Create User
              </button>
            </form>

            {/* Existing Users Table */}
            <div className="rounded-xl pp-card overflow-auto">
              <table className="w-full text-sm text-left pp-table">
                <thead className="">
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
                  <table className="w-full text-xs text-left pp-table">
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
                        <tr key={s.id} className="border-t border-[var(--border-color)]">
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
            <div className="rounded-xl pp-card overflow-auto">
              <table className="w-full text-sm text-left pp-table">
                <thead className="">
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
                    <tr key={r.id} className="border-t border-[var(--border-color)]">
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
            <div className="rounded-xl pp-card p-4">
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
      </div>

      {/* SNAPSHOT PREVIEW MODAL */}
      {previewSnapshot && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-2xl max-h-[85vh] overflow-auto rounded-2xl pp-card p-6 shadow-2xl space-y-4">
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
              <table className="w-full text-xs text-left pp-table">
                <thead className="bg-slate-50 sticky top-0">
                  <tr>
                    <th className="p-2">Item Name</th>
                    <th className="p-2">Raw Qty</th>
                  </tr>
                </thead>
                <tbody>
                  {(previewSnapshot.raw_rows || []).map((r, i) => (
                    <tr key={i} className="border-t border-[var(--border-color)]">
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
            className="w-full max-w-md rounded-2xl pp-card p-6 shadow-2xl space-y-4"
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
                className="mt-1 w-full rounded-lg px-3 py-2 text-sm pp-input"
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
                  className="mt-1 w-full rounded-lg px-3 py-2 text-sm pp-input"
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
                  className="mt-1 w-full rounded-lg px-3 py-2 text-sm pp-input"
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
            className="w-full max-w-md rounded-2xl pp-card p-6 shadow-2xl space-y-4"
          >
            <h2 className="text-lg font-bold">Edit Mapped Item</h2>
            <div>
              <label className="block text-xs font-medium text-slate-600">Item Name</label>
              <input
                required
                value={editingItem.name}
                onChange={(e) => setEditingItem({ ...editingItem, name: e.target.value })}
                className="mt-1 w-full rounded-lg px-3 py-2 text-sm pp-input"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600">Department (Move)</label>
              <select
                value={editingItem.department_id || ""}
                onChange={(e) =>
                  setEditingItem({ ...editingItem, department_id: e.target.value || null })
                }
                className="mt-1 w-full rounded-lg px-3 py-2 text-sm pp-input"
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
                  className="mt-1 w-full rounded-lg px-3 py-2 text-sm pp-input"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600">Unit</label>
                <input
                  value={editingItem.unit}
                  onChange={(e) => setEditingItem({ ...editingItem, unit: e.target.value })}
                  className="mt-1 w-full rounded-lg px-3 py-2 text-sm pp-input"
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
                className="rounded-lg pp-btn-primary px-4 py-2 text-xs font-bold"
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
          <div className="w-full max-w-3xl max-h-[85vh] overflow-auto rounded-2xl pp-card p-6 shadow-2xl">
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
    <tr className="border-t border-[var(--border-color)] align-top">
      <td className="p-3">
        <div className="font-medium text-xs">{user.full_name || user.email}</div>
        <div className="text-[11px] text-slate-500">{user.email}</div>
      </td>
      <td className="p-3">
        <select
          value={role}
          onChange={(e) => setRole(e.target.value as UserRole)}
          className="rounded px-2 py-1 text-xs pp-input"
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
          className="rounded pp-btn-primary px-3 py-1 text-xs font-bold"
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
    <div className="rounded-xl pp-subtle p-4 space-y-3">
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
          className="rounded px-2 py-1.5 text-xs pp-input"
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
          className="rounded px-2 py-1.5 text-xs pp-input"
        />
        <input
          value={unit}
          onChange={(e) => setUnit(e.target.value)}
          placeholder="Unit"
          className="rounded px-2 py-1.5 text-xs pp-input"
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
          className="rounded-lg pp-btn-primary px-3 py-1.5 text-xs font-bold"
        >
          Save Mapping
        </button>
      </div>
    </div>
  );
}
