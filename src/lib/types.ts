export type UserRole = "super_admin" | "admin" | "planner" | "viewer";

export type AppTab =
  | "dashboard"
  | "import"
  | "export"
  | "catalog"
  | "dispatch"
  | "hampers"
  | "departments"
  | "users"
  | "history";

export const ALL_TABS: { id: AppTab; label: string }[] = [
  { id: "dashboard", label: "Dashboard" },
  { id: "import", label: "Daily Import" },
  { id: "export", label: "PO Export" },
  { id: "catalog", label: "Master Catalog" },
  { id: "dispatch", label: "Dispatch Item List" },
  { id: "hampers", label: "Hamper Rules" },
  { id: "departments", label: "Departments" },
  { id: "users", label: "Users & Access" },
  { id: "history", label: "History & Logs" },
];

export interface Department {
  id: string;
  name: string;
}

export interface Profile {
  id: string;
  email: string;
  full_name: string | null;
  role: UserRole;
  department_id: string | null;
  allowed_tabs: AppTab[] | null;
}

export interface MasterItem {
  id: string;
  name: string;
  department_id: string | null;
  category: string;
  unit: string;
  is_dispatch: boolean;
  is_active: boolean;
}

export interface HamperRule {
  id: string;
  parent_item_id: string;
  component_item_id: string;
  qty_per_hamper: number;
  keep_parent_in_po: boolean;
}

export interface RawParsedRow {
  itemName: string;
  qty: number;
}

export interface TempMapping {
  itemName: string;
  departmentName: string;
  category: string;
  unit: string;
  isDispatch: boolean;
  savePermanent: boolean;
  mappedToExistingName?: string;
}

export interface ProcessedLine {
  itemName: string;
  departmentName: string;
  category: string;
  unit: string;
  sourceQty: number;
  addedHamperQty: number;
  finalPoQty: number;
  lineType: "po" | "dispatch_removed" | "hamper_expanded";
}

export interface HamperLogEntry {
  parentName: string;
  parentQty: number;
  componentName: string;
  qtyPerHamper: number;
  addedQty: number;
}

export interface ProcessingResult {
  rawRowSum: number;
  dispatchRemovedQty: number;
  hamperExpandedQty: number;
  hamperAddedQty: number;
  netPoQty: number;
  isBalanced: boolean;
  poLines: ProcessedLine[];
  dispatchLines: ProcessedLine[];
  hamperExpandedLines: ProcessedLine[];
  hamperLogs: HamperLogEntry[];
}

export interface DailyRun {
  id: string;
  run_date: string;
  status: "draft" | "finalized";
  raw_row_sum: number;
  dispatch_removed_qty: number;
  hamper_expanded_qty: number;
  hamper_added_qty: number;
  net_po_qty: number;
  is_balanced: boolean;
  created_by: string | null;
  locked_by: string | null;
  locked_at: string | null;
  created_at: string;
}

export interface AuditLog {
  id: string;
  run_id: string | null;
  action: string;
  actor_email: string | null;
  details: string | null;
  created_at: string;
}

export interface PoSnapshot {
  id: string;
  run_date: string;
  action: "UPLOAD" | "RESET_DELETE" | "FINALIZE_LOCK" | "DISPATCH_MOVE" | "ROLLBACK_RESTORE" | string;
  actor_email: string;
  actor_role: string;
  note: string | null;
  raw_row_sum: number;
  dispatch_qty: number;
  net_po_qty: number;
  is_balanced: boolean;
  raw_rows: RawParsedRow[];
  temp_mappings: Record<string, TempMapping>;
  dispatch_overrides: Record<string, { qty?: number; includeInPo?: boolean; targetDept?: string }>;
  created_at: string;
  expires_at: string;
}
