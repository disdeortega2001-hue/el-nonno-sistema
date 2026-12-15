export interface ManualBackupStats {
  products: number;
  clients: number;
  sales: number;
  purchases: number;
}

export interface ManualBackupEntry {
  id: string;
  created_at: string;
  label: string;
  stats: ManualBackupStats;
  payloadJson: string;
}

const STORAGE_KEY = "el_nonno_manual_backups_v1";
const MAX_BACKUPS = 12;

function readStorage(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStorage(entries: ManualBackupEntry[]): void {
  if (typeof window === "undefined") return;
  const copy = [...entries];
  while (copy.length > 0) {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(copy));
      return;
    } catch {
      // Evict the oldest backup if browser storage is near quota
      copy.pop();
    }
  }
  window.localStorage.setItem(STORAGE_KEY, "[]");
}

function parseBackupStats(rawJson: string): ManualBackupStats {
  const parsed = JSON.parse(rawJson) as {
    tables?: Record<string, unknown[]>;
  };
  if (
    !parsed ||
    typeof parsed !== "object" ||
    !parsed.tables ||
    typeof parsed.tables !== "object"
  ) {
    throw new Error("El respaldo no tiene un formato válido.");
  }
  const tables = parsed.tables;
  return {
    products: Array.isArray(tables["products"]) ? tables["products"].length : 0,
    clients: Array.isArray(tables["clients"]) ? tables["clients"].length : 0,
    sales: Array.isArray(tables["sales_docs"]) ? tables["sales_docs"].length : 0,
    purchases: Array.isArray(tables["purchases"]) ? tables["purchases"].length : 0,
  };
}

export function listManualBackups(): ManualBackupEntry[] {
  const raw = readStorage();
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is ManualBackupEntry =>
        Boolean(item) &&
        typeof item === "object" &&
        typeof item.id === "string" &&
        typeof item.created_at === "string" &&
        typeof item.label === "string" &&
        typeof item.payloadJson === "string",
    );
  } catch {
    return [];
  }
}

export function saveManualBackup(rawJson: string, label?: string): ManualBackupEntry {
  const stats = parseBackupStats(rawJson);
  const now = new Date().toISOString();
  const cleanLabel = label?.trim() || `Respaldo manual`;
  const entry: ManualBackupEntry = {
    id: `bk-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    created_at: now,
    label: cleanLabel.slice(0, 80),
    stats,
    payloadJson: rawJson,
  };
  const current = listManualBackups();
  const next = [entry, ...current].slice(0, MAX_BACKUPS);
  writeStorage(next);
  return entry;
}

export function deleteManualBackup(id: string): ManualBackupEntry[] {
  const next = listManualBackups().filter((b) => b.id !== id);
  writeStorage(next);
  return next;
}
