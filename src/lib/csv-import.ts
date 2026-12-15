import { parseAmount, round2 } from "./format";
import { round3 } from "./pricing";

export interface ParsedProductImportRow {
  rowNumber: number;
  code: string;
  name: string;
  categoryName: string;
  unit: string;
  cost: number;
  price_detal: number;
  price_mayor: number;
  stock: number;
  min_stock: number;
  brand: string;
  barcode: string;
  location: string;
  active: boolean;
  action: "create" | "update" | "error";
  error?: string;
}

export const PRODUCT_CSV_TEMPLATE_ROWS: (string | number)[][] = [
  [
    "Código",
    "Nombre",
    "Categoría",
    "Unidad",
    "Costo $",
    "Detal $",
    "Mayor $",
    "Stock",
    "Mínimo",
    "Marca",
    "Código barras",
    "Ubicación",
    "Activo",
  ],
  [
    "VIV-0100",
    "Arroz blanco 1 kg",
    "Víveres",
    "und",
    1.15,
    1.5,
    1.3,
    60,
    15,
    "Mary",
    "7591000001001",
    "Pasillo 1",
    "Sí",
  ],
  [
    "CHA-0100",
    "Queso paisa 1 kg",
    "Charcutería",
    "kg",
    6.2,
    8.5,
    7.6,
    12.5,
    3,
    "Paisa",
    "",
    "Cava 1",
    "Sí",
  ],
];

function stripBomAndNormalize(text: string): string {
  return text
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");
}

function detectDelimiter(headerLine: string): string {
  const candidates = [";", ",", "\t"];
  let best = ";";
  let bestCount = -1;
  for (const delim of candidates) {
    let count = 0;
    let inQuotes = false;
    for (let i = 0; i < headerLine.length; i++) {
      const ch = headerLine[i];
      if (ch === '"') inQuotes = !inQuotes;
      else if (ch === delim && !inQuotes) count++;
    }
    if (count > bestCount) {
      bestCount = count;
      best = delim;
    }
  }
  return bestCount > 0 ? best : ",";
}

/** Splits delimited CSV/TSV text respecting quoted fields and escaped quotes. */
export function parseCsvMatrix(rawText: string): string[][] {
  const text = stripBomAndNormalize(rawText).trim();
  if (!text) return [];

  const firstNewline = text.indexOf("\n");
  const firstLine = firstNewline === -1 ? text : text.slice(0, firstNewline);
  const delim = detectDelimiter(firstLine);

  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delim) {
      row.push(cell.trim());
      cell = "";
    } else if (ch === "\n") {
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }
  row.push(cell.trim());
  if (row.some((c) => c.length > 0)) rows.push(row);
  return rows;
}

function normalizeHeader(h: string): string {
  return h
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[$()]/g, " ")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

type FieldKey =
  | "code"
  | "name"
  | "categoryName"
  | "unit"
  | "cost"
  | "price_detal"
  | "price_mayor"
  | "stock"
  | "min_stock"
  | "brand"
  | "barcode"
  | "location"
  | "active";

const HEADER_ALIASES: Record<string, FieldKey> = {
  codigo: "code",
  code: "code",
  cod: "code",
  sku: "code",
  referencia: "code",
  nombre: "name",
  producto: "name",
  descripcion: "name",
  name: "name",
  categoria: "categoryName",
  category: "categoryName",
  departamento: "categoryName",
  depto: "categoryName",
  unidad: "unit",
  unit: "unit",
  und: "unit",
  costo: "cost",
  "costo usd": "cost",
  cost: "cost",
  "precio costo": "cost",
  detal: "price_detal",
  "precio detal": "price_detal",
  "detal usd": "price_detal",
  pvp: "price_detal",
  precio: "price_detal",
  "price detal": "price_detal",
  mayor: "price_mayor",
  "precio mayor": "price_mayor",
  "mayor usd": "price_mayor",
  "price mayor": "price_mayor",
  stock: "stock",
  existencia: "stock",
  cantidad: "stock",
  inventario: "stock",
  minimo: "min_stock",
  "stock minimo": "min_stock",
  "min stock": "min_stock",
  min: "min_stock",
  marca: "brand",
  brand: "brand",
  "codigo barras": "barcode",
  "codigo de barras": "barcode",
  barcode: "barcode",
  ean: "barcode",
  ubicacion: "location",
  location: "location",
  estante: "location",
  activo: "active",
  active: "active",
  estado: "active",
};

function parseBoolCell(raw: string): boolean {
  const s = raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
  if (!s) return true;
  return !["no", "0", "false", "inactivo", "off"].includes(s);
}

function autoProductCode(name: string, rowNum: number): string {
  const clean = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9]/g, "")
    .toUpperCase()
    .slice(0, 4);
  return `${clean || "IMP"}-${String(rowNum).padStart(3, "0")}`;
}

export function parseProductsCsv(
  rawText: string,
  existingCodes: Set<string>,
): { rows: ParsedProductImportRow[]; missingRequiredColumns: string[] } {
  const matrix = parseCsvMatrix(rawText);
  if (matrix.length === 0) {
    return { rows: [], missingRequiredColumns: ["No se encontraron filas en el archivo."] };
  }

  const headerRow = matrix[0]!;
  const colToField = new Map<number, FieldKey>();
  headerRow.forEach((cell, idx) => {
    const key = HEADER_ALIASES[normalizeHeader(cell)];
    if (key && ![...colToField.values()].includes(key)) {
      colToField.set(idx, key);
    }
  });

  if (![...colToField.values()].includes("name")) {
    return {
      rows: [],
      missingRequiredColumns: ['Falta la columna obligatoria "Nombre" (o "Producto").'],
    };
  }

  const seenCodesInFile = new Set<string>();
  const rows: ParsedProductImportRow[] = [];

  for (let i = 1; i < matrix.length; i++) {
    const cells = matrix[i]!;
    const raw: Partial<Record<FieldKey, string>> = {};
    colToField.forEach((field, colIdx) => {
      raw[field] = (cells[colIdx] ?? "").trim();
    });

    const name = (raw.name ?? "").trim();
    let code = (raw.code ?? "").trim().toUpperCase();
    if (!code && name) code = autoProductCode(name, i + 1);

    const cost = round2(Math.max(0, parseAmount(raw.cost ?? "")));
    const detalRaw = parseAmount(raw.price_detal ?? "");
    const mayorRaw = parseAmount(raw.price_mayor ?? "");
    const price_detal = round2(Math.max(0, detalRaw || mayorRaw));
    const price_mayor = round2(Math.max(0, mayorRaw || price_detal));
    const stock = Math.max(0, round3(parseAmount(raw.stock ?? "")));
    const min_stock = Math.max(0, round3(parseAmount(raw.min_stock ?? "")));
    const unit = (raw.unit ?? "").trim().toLowerCase() || "und";
    const categoryName = (raw.categoryName ?? "").trim();
    const brand = (raw.brand ?? "").trim();
    const barcode = (raw.barcode ?? "").trim();
    const location = (raw.location ?? "").trim();
    const active = parseBoolCell(raw.active ?? "");

    let error: string | undefined;
    if (!name) {
      error = "Falta el nombre del producto";
    } else if (price_detal <= 0 && price_mayor <= 0) {
      error = "El precio detal debe ser mayor a 0";
    } else if (seenCodesInFile.has(code)) {
      error = `Código duplicado en el archivo (${code})`;
    }
    if (code) seenCodesInFile.add(code);

    const action: ParsedProductImportRow["action"] = error
      ? "error"
      : existingCodes.has(code)
        ? "update"
        : "create";

    rows.push({
      rowNumber: i + 1,
      code,
      name,
      categoryName,
      unit,
      cost,
      price_detal,
      price_mayor,
      stock,
      min_stock,
      brand,
      barcode,
      location,
      active,
      action,
      ...(error ? { error } : {}),
    });
  }

  return { rows, missingRequiredColumns: [] };
}
