import * as XLSX from "xlsx-js-style";
import {
  Department,
  HamperLogEntry,
  HamperRule,
  MasterItem,
  ProcessedLine,
  ProcessingResult,
  RawParsedRow,
  TempMapping,
} from "./types";

const IGNORED_NAMES = new Set([
  "",
  "store name",
  "item name",
  "total",
  "grand total",
  "sub total",
  "subtotal",
  "all groups",
  "all group",
  "all total",
  "cakes",
  "desserts",
  "cheesecakes",
  "croissant",
  "crossiant",
  "gooey cookies",
  "hamper items",
  "other",
  "brownies",
  "tea cake",
  "pastry",
  "jar",
  "chocolate",
]);

function isIgnoredSummaryRow(rawName: string): boolean {
  const low = rawName.trim().toLowerCase();
  if (!low || IGNORED_NAMES.has(low)) return true;
  if (low.includes("all groups") || low.includes("grand total") || low === "all group") return true;
  if (low.startsWith("total ") || low.endsWith(" total")) return true;
  if (/\d{1,2}-[a-z]{3}-\d{4}/i.test(rawName)) return true;
  return false;
}

export function normalizeName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "").trim();
}

function getBigrams(str: string): string[] {
  const s = normalizeName(str);
  if (s.length < 2) return [s];
  const bigrams: string[] = [];
  for (let i = 0; i < s.length - 1; i++) {
    bigrams.push(s.slice(i, i + 2));
  }
  return bigrams;
}

export function similarityScore(a: string, b: string): number {
  const ba = getBigrams(a);
  const bb = getBigrams(b);
  if (!ba.length || !bb.length) return 0;
  const counts = new Map<string, number>();
  for (const bg of ba) counts.set(bg, (counts.get(bg) || 0) + 1);
  let matches = 0;
  for (const bg of bb) {
    const c = counts.get(bg) || 0;
    if (c > 0) {
      matches++;
      counts.set(bg, c - 1);
    }
  }
  return (2 * matches) / (ba.length + bb.length);
}

export function findFuzzyMatches(itemName: string, masterItems: MasterItem[], limit = 3) {
  return masterItems
    .map((item) => ({ item, score: similarityScore(itemName, item.name) }))
    .filter((x) => x.score >= 0.45)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

/**
 * Parses Distribution Plan Excel:
 * - Only extracts Item Name (col 1 if col 0 is numeric/blank/pricing, else col 0)
 * - Sums all numeric store columns on that row
 * - ALWAYS IGNORES the last column ("Total" column)
 * - Ignores summary rows such as "All groups", "Total", "Grand Total"
 */
export async function parseDistributionExcel(file: File): Promise<RawParsedRow[]> {
  const buffer = await file.arrayBuffer();
  const wb = XLSX.read(buffer, { type: "array" });
  const sheetName =
    wb.SheetNames.find((s) => s.toLowerCase().includes("distribution")) ||
    wb.SheetNames[0];
  const ws = wb.Sheets[sheetName];
  const rows: unknown[][] = XLSX.utils.sheet_to_json(ws, { header: 1, defval: "" });

  if (!rows.length) return [];

  let maxCol = 0;
  for (let i = 0; i < Math.min(5, rows.length); i++) {
    const r = rows[i] || [];
    for (let c = r.length - 1; c >= 0; c--) {
      if (String(r[c] ?? "").trim() !== "") {
        if (c > maxCol) maxCol = c;
        break;
      }
    }
  }

  let nameCol = 1;
  const headerText0 = String(rows[0]?.[0] ?? "").toLowerCase();
  const headerText1 = String(rows[0]?.[1] ?? "").toLowerCase();
  if (headerText0.includes("item") || (headerText0.includes("name") && !headerText1)) {
    nameCol = 0;
  }

  const aggregated = new Map<string, { displayName: string; qty: number }>();

  for (const row of rows) {
    if (!row || row.length === 0) continue;
    const rawName = String(row[nameCol] ?? "").trim();
    if (isIgnoredSummaryRow(rawName)) continue;

    let rowSum = 0;
    const startCol = nameCol + 1;
    const endCol = maxCol;
    for (let c = startCol; c < endCol; c++) {
      const val = row[c];
      if (typeof val === "number" && Number.isFinite(val)) {
        rowSum += val;
      } else if (typeof val === "string") {
        const cleaned = val.replace(/,/g, "").trim();
        if (cleaned !== "" && cleaned !== "-") {
          const num = Number(cleaned);
          if (Number.isFinite(num)) rowSum += num;
        }
      }
    }

    if (rowSum <= 0) continue;

    const key = normalizeName(rawName);
    const existing = aggregated.get(key);
    if (existing) {
      existing.qty += rowSum;
    } else {
      aggregated.set(key, { displayName: rawName, qty: rowSum });
    }
  }

  return Array.from(aggregated.values()).map((v) => ({
    itemName: v.displayName,
    qty: v.qty,
  }));
}

/**
 * Processes parsed rows against:
 * 1. Master Catalog + Temporary mappings
 * 2. Dispatch removal (by mapped is_dispatch flag) + optional daily overrides
 * 3. Hamper / Combo Expansion (adds parentQty * qty_per_hamper to component item)
 * 4. Reconciliation verification
 */
export function processDistributionRows(
  rawRows: RawParsedRow[],
  masterItems: MasterItem[],
  departments: Department[],
  hamperRules: HamperRule[],
  tempMappings: Record<string, TempMapping>,
  dispatchOverrides: Record<string, { qty?: number; includeInPo?: boolean; targetDept?: string }> = {}
): ProcessingResult {
  const deptById = new Map(departments.map((d) => [d.id, d.name]));
  const itemByNorm = new Map<string, MasterItem>();
  const itemById = new Map<string, MasterItem>();
  for (const item of masterItems) {
    itemByNorm.set(normalizeName(item.name), item);
    itemById.set(item.id, item);
  }

  const rulesByParentId = new Map<string, HamperRule[]>();
  for (const r of hamperRules) {
    const arr = rulesByParentId.get(r.parent_item_id) || [];
    arr.push(r);
    rulesByParentId.set(r.parent_item_id, arr);
  }

  const rawRowSum = rawRows.reduce((s, r) => s + r.qty, 0);
  const dispatchLines: ProcessedLine[] = [];
  const hamperExpandedLines: ProcessedLine[] = [];
  const hamperLogs: HamperLogEntry[] = [];
  const poMap = new Map<string, ProcessedLine>();

  const ensurePoEntry = (
    itemName: string,
    departmentName: string,
    category: string,
    unit: string
  ) => {
    const key = normalizeName(itemName);
    let entry = poMap.get(key);
    if (!entry) {
      entry = {
        itemName,
        departmentName,
        category,
        unit,
        sourceQty: 0,
        addedHamperQty: 0,
        finalPoQty: 0,
        lineType: "po",
      };
      poMap.set(key, entry);
    }
    return entry;
  };

  for (const raw of rawRows) {
    const temp = tempMappings[raw.itemName];
    const resolvedMaster = temp?.mappedToExistingName
      ? itemByNorm.get(normalizeName(temp.mappedToExistingName))
      : itemByNorm.get(normalizeName(raw.itemName));

    const itemName = resolvedMaster?.name || raw.itemName;
    const departmentName = resolvedMaster
      ? deptById.get(resolvedMaster.department_id || "") || "Unassigned"
      : temp?.departmentName || "Unassigned";
    const category = resolvedMaster?.category || temp?.category || "Other";
    const unit = resolvedMaster?.unit || temp?.unit || "Piece";
    const isDispatch = resolvedMaster ? resolvedMaster.is_dispatch : Boolean(temp?.isDispatch);
    const override = dispatchOverrides[itemName];

    // Rule: Hamper / Combo expansion (RUNS BEFORE Dispatch check so hampers marked as Dispatch still expand!)
    const rules = resolvedMaster ? rulesByParentId.get(resolvedMaster.id) || [] : [];
    if (rules.length > 0) {
      const keepParent = rules.some((r) => r.keep_parent_in_po);
      for (const rule of rules) {
        const comp = itemById.get(rule.component_item_id);
        if (!comp) continue;
        const addedQty = raw.qty * Number(rule.qty_per_hamper);
        const compDept = deptById.get(comp.department_id || "") || "Unassigned";
        const compEntry = ensurePoEntry(comp.name, compDept, comp.category, comp.unit);
        compEntry.addedHamperQty += addedQty;
        compEntry.finalPoQty += addedQty;

        hamperLogs.push({
          parentName: itemName,
          parentQty: raw.qty,
          componentName: comp.name,
          qtyPerHamper: Number(rule.qty_per_hamper),
          addedQty,
        });
      }

      if (keepParent) {
        const parentEntry = ensurePoEntry(itemName, departmentName, category, unit);
        parentEntry.sourceQty += raw.qty;
        parentEntry.finalPoQty += raw.qty;
      } else {
        hamperExpandedLines.push({
          itemName,
          departmentName,
          category,
          unit,
          sourceQty: raw.qty,
          addedHamperQty: 0,
          finalPoQty: 0,
          lineType: "hamper_expanded",
        });
      }
      continue;
    }

    // Rule: Dispatch items (editable / optionally moved back to PO for today)
    if (isDispatch && !override?.includeInPo) {
      const effectiveQty = override?.qty !== undefined ? override.qty : raw.qty;
      dispatchLines.push({
        itemName,
        departmentName: "Dispatch",
        category,
        unit,
        sourceQty: effectiveQty,
        addedHamperQty: 0,
        finalPoQty: 0,
        lineType: "dispatch_removed",
      });
      continue;
    }

    // Standard PO item (or Dispatch item temporarily included for today)
    const effectiveDept = override?.includeInPo && override.targetDept
      ? override.targetDept
      : departmentName;
    const effectiveQty = override?.includeInPo && override.qty !== undefined
      ? override.qty
      : raw.qty;
    const entry = ensurePoEntry(itemName, effectiveDept, category, unit);
    entry.sourceQty += effectiveQty;
    entry.finalPoQty += effectiveQty;
  }

  const poLines = Array.from(poMap.values())
    .filter((l) => l.finalPoQty > 0)
    .sort((a, b) => a.category.localeCompare(b.category) || a.itemName.localeCompare(b.itemName));

  const dispatchRemovedQty = dispatchLines.reduce((s, l) => s + l.sourceQty, 0);
  const hamperExpandedQty = hamperExpandedLines.reduce((s, l) => s + l.sourceQty, 0);
  const hamperAddedQty = poLines.reduce((s, l) => s + l.addedHamperQty, 0);
  const netPoQty = poLines.reduce((s, l) => s + l.finalPoQty, 0);

  const expectedTotal = dispatchRemovedQty + hamperExpandedQty + (netPoQty - hamperAddedQty);
  const isBalanced = Math.abs(rawRowSum - expectedTotal) < 0.001;

  return {
    rawRowSum,
    dispatchRemovedQty,
    hamperExpandedQty,
    hamperAddedQty,
    netPoQty,
    isBalanced,
    poLines,
    dispatchLines,
    hamperExpandedLines,
    hamperLogs,
  };
}

/**
 * Exports a single department PO matching Bakery.xlsx format:
 * Columns: Category | Name | Quantity | Unit
 */
export function exportDepartmentExcel(departmentName: string, lines: ProcessedLine[], runDate: string) {
  const rows = lines
    .filter((l) =>
      departmentName === "Dispatch"
        ? l.lineType === "dispatch_removed" && l.sourceQty > 0
        : l.departmentName === departmentName && l.finalPoQty > 0
    )
    .sort((a, b) => a.category.localeCompare(b.category) || a.itemName.localeCompare(b.itemName))
    .map((l) => ({
      Category: l.category,
      Name: l.itemName,
      Quantity: departmentName === "Dispatch" ? l.sourceQty : l.finalPoQty,
      Unit: l.unit,
    }));

  const ws = XLSX.utils.json_to_sheet(rows);

  // Color & style first row (header row: Category | Name | Quantity | Unit)
  const headerCols = ["A1", "B1", "C1", "D1"];
  const headerBg = departmentName === "Dispatch" ? "B45309" : "1E3A5F";
  for (const addr of headerCols) {
    if (!ws[addr]) continue;
    ws[addr].s = {
      fill: { fgColor: { rgb: headerBg } },
      font: { bold: true, color: { rgb: "FFFFFF" }, sz: 11 },
      alignment: { horizontal: addr === "C1" ? "right" : "left", vertical: "center" },
      border: {
        top: { style: "thin", color: { rgb: "CBD5E1" } },
        bottom: { style: "thin", color: { rgb: "CBD5E1" } },
        left: { style: "thin", color: { rgb: "CBD5E1" } },
        right: { style: "thin", color: { rgb: "CBD5E1" } },
      },
    };
  }
  ws["!cols"] = [{ wch: 20 }, { wch: 42 }, { wch: 12 }, { wch: 12 }];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Sheet1");
  XLSX.writeFile(wb, `${departmentName}_PO_${runDate}.xlsx`);
}

/**
 * Exports ALL departments (+ Dispatch if non-empty) as SEPARATE Excel files,
 * each named by its department name (e.g., Bakery_PO_2026-12-21.xlsx).
 */
export function exportAllDepartmentsExcel(
  departmentNames: string[],
  poLines: ProcessedLine[],
  dispatchLines: ProcessedLine[],
  runDate: string
) {
  const tasks: (() => void)[] = [];

  for (const dept of departmentNames) {
    const hasItems = poLines.some((l) => l.departmentName === dept && l.finalPoQty > 0);
    if (!hasItems) continue;
    tasks.push(() => exportDepartmentExcel(dept, poLines, runDate));
  }

  if (dispatchLines.some((l) => l.sourceQty > 0)) {
    tasks.push(() => exportDepartmentExcel("Dispatch", dispatchLines, runDate));
  }

  // Slight delay between downloads so browsers do not block multiple files
  tasks.forEach((downloadFn, index) => {
    setTimeout(downloadFn, index * 300);
  });
}

// ==================== BULK TEMPLATE & IMPORT HELPERS ====================

function parseBoolFlag(val: unknown): boolean {
  const s = String(val ?? "").trim().toLowerCase();
  return s === "yes" || s === "true" || s === "1" || s === "y";
}

export function downloadDepartmentsTemplate() {
  const rows = [
    { Name: "Bakery" },
    { Name: "Classic" },
    { Name: "Dessert" },
    { Name: "Bread" },
  ];
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Departments");
  XLSX.writeFile(wb, "Departments_Bulk_Template.xlsx");
}

export async function parseDepartmentsExcel(file: File): Promise<string[]> {
  const buffer = await file.arrayBuffer();
  const wb = XLSX.read(buffer, { type: "array" });
  const ws = wb.Sheets[wb.SheetNames[0]];
  const rows: Record<string, unknown>[] = XLSX.utils.sheet_to_json(ws, { defval: "" });
  const names = new Set<string>();
  for (const r of rows) {
    const val = String(r.Name ?? r.name ?? r.Department ?? r.department ?? "").trim();
    if (val) names.add(val);
  }
  return Array.from(names);
}

export function downloadItemsTemplate() {
  const rows = [
    {
      "Item Name": "Chocolate Truffle Eggless Cake (500 Gms)",
      Department: "Classic",
      Category: "Cakes",
      Unit: "Piece",
      "Is Dispatch": "No",
    },
    {
      "Item Name": "Base Brownie",
      Department: "Bakery",
      Category: "Brownies",
      Unit: "Piece",
      "Is Dispatch": "No",
    },
    {
      "Item Name": "Gift Hamper Box (Example Dispatch)",
      Department: "Bakery",
      Category: "Hamper Items",
      Unit: "Piece",
      "Is Dispatch": "Yes",
    },
  ];
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Items");
  XLSX.writeFile(wb, "Master_Items_Bulk_Template.xlsx");
}

export interface BulkItemRow {
  name: string;
  departmentName: string;
  category: string;
  unit: string;
  isDispatch: boolean;
}

export async function parseItemsExcel(file: File): Promise<BulkItemRow[]> {
  const buffer = await file.arrayBuffer();
  const wb = XLSX.read(buffer, { type: "array" });
  const ws = wb.Sheets[wb.SheetNames[0]];
  const rows: Record<string, unknown>[] = XLSX.utils.sheet_to_json(ws, { defval: "" });
  const result: BulkItemRow[] = [];
  for (const r of rows) {
    const name = String(r["Item Name"] ?? r["Name"] ?? r["item_name"] ?? r["name"] ?? "").trim();
    if (!name) continue;
    const departmentName = String(
      r["Department"] ?? r["Sub Category"] ?? r["department"] ?? "Bakery"
    ).trim();
    const category = String(r["Category"] ?? r["category"] ?? "Other").trim() || "Other";
    const unit = String(r["Unit"] ?? r["unit"] ?? "Piece").trim() || "Piece";
    const isDispatch = parseBoolFlag(
      r["Is Dispatch"] ?? r["Dispatch"] ?? r["is_dispatch"] ?? r["dispatch"] ?? "No"
    );
    result.push({ name, departmentName, category, unit, isDispatch });
  }
  return result;
}

export function downloadHamperRulesTemplate() {
  const rows = [
    {
      "Hamper Item": "Gift Hamper A",
      "Component Item": "Base Brownie",
      "Qty Per Hamper": 1,
      "Keep Parent In PO": "No",
    },
    {
      "Hamper Item": "Gift Hamper A",
      "Component Item": "Butter Croissant",
      "Qty Per Hamper": 2,
      "Keep Parent In PO": "No",
    },
  ];
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "HamperRules");
  XLSX.writeFile(wb, "Hamper_Rules_Bulk_Template.xlsx");
}

export interface BulkHamperRuleRow {
  parentName: string;
  componentName: string;
  qtyPerHamper: number;
  keepParentInPo: boolean;
}

export async function parseHamperRulesExcel(file: File): Promise<BulkHamperRuleRow[]> {
  const buffer = await file.arrayBuffer();
  const wb = XLSX.read(buffer, { type: "array" });
  const ws = wb.Sheets[wb.SheetNames[0]];
  const rows: Record<string, unknown>[] = XLSX.utils.sheet_to_json(ws, { defval: "" });
  const result: BulkHamperRuleRow[] = [];
  for (const r of rows) {
    const parentName = String(
      r["Hamper Item"] ?? r["Parent Item"] ?? r["parent_item"] ?? ""
    ).trim();
    const componentName = String(
      r["Component Item"] ?? r["Inside Item"] ?? r["component_item"] ?? ""
    ).trim();
    if (!parentName || !componentName) continue;
    const qtyRaw = Number(r["Qty Per Hamper"] ?? r["Qty"] ?? r["qty_per_hamper"] ?? 1);
    const qtyPerHamper = Number.isFinite(qtyRaw) && qtyRaw > 0 ? qtyRaw : 1;
    const keepParentInPo = parseBoolFlag(
      r["Keep Parent In PO"] ?? r["keep_parent_in_po"] ?? "No"
    );
    result.push({ parentName, componentName, qtyPerHamper, keepParentInPo });
  }
  return result;
}

export function downloadDispatchTemplate() {
  const rows = [
    {
      "Item Name": "Gift Hamper Box",
      Category: "Hamper Items",
      Unit: "Piece",
    },
    {
      "Item Name": "Candle Pack",
      Category: "Accessories",
      Unit: "Piece",
    },
  ];
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "DispatchItems");
  XLSX.writeFile(wb, "Dispatch_Items_Bulk_Template.xlsx");
}

export interface BulkDispatchItemRow {
  name: string;
  category: string;
  unit: string;
}

export async function parseDispatchItemsExcel(file: File): Promise<BulkDispatchItemRow[]> {
  const buffer = await file.arrayBuffer();
  const wb = XLSX.read(buffer, { type: "array" });
  const ws = wb.Sheets[wb.SheetNames[0]];
  const rows: Record<string, unknown>[] = XLSX.utils.sheet_to_json(ws, { defval: "" });
  const result: BulkDispatchItemRow[] = [];
  for (const r of rows) {
    const name = String(
      r["Item Name"] ?? r["Name"] ?? r["item_name"] ?? r["name"] ?? r["Dispatch Item"] ?? ""
    ).trim();
    if (!name) continue;
    const category = String(r["Category"] ?? r["category"] ?? "Dispatch").trim() || "Dispatch";
    const unit = String(r["Unit"] ?? r["unit"] ?? "Piece").trim() || "Piece";
    result.push({ name, category, unit });
  }
  return result;
}
