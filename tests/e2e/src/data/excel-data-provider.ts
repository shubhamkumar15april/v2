import readXlsxFile from "read-excel-file/node";
import { resolvePlaceholders, type PlaceholderContext } from "./placeholders";
import { sheetSchemas, type SheetName, type TestDataSheets } from "./models";

type Cell = string | number | boolean | Date | null;

/** Thrown for any workbook problem, with the sheet, row and column that caused it. */
export class TestDataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TestDataError";
  }
}

function cellText(cell: Cell): string {
  if (cell === null) return "";
  if (cell instanceof Date) return cell.toISOString().slice(0, 10);
  return String(cell).trim();
}

/**
 * Excel-backed test data. Each worksheet is a table whose first row holds column names (see `sheetSchemas`).
 * Cells may contain placeholders (`{{unique}}`, `{{date:+7}}`, …) that are resolved once, at load time, so a
 * record keeps the same values for the whole worker. Rows with an empty `key` are ignored (use them as notes).
 */
export class ExcelDataProvider {
  private constructor(private readonly sheets: { [S in SheetName]: TestDataSheets[S][] }) {}

  static async load(file: string, context: PlaceholderContext): Promise<ExcelDataProvider> {
    let workbook: { sheet: string; data: Cell[][] }[];
    try {
      workbook = (await readXlsxFile(file)) as { sheet: string; data: Cell[][] }[];
    } catch (error) {
      throw new TestDataError(`Cannot read test data workbook ${file}: ${(error as Error).message}`);
    }

    const byName = new Map(workbook.map((sheet) => [sheet.sheet, sheet.data]));
    const sheets = {} as { [S in SheetName]: TestDataSheets[S][] };
    for (const name of Object.keys(sheetSchemas) as SheetName[]) {
      const data = byName.get(name);
      if (!data) throw new TestDataError(`Worksheet "${name}" is missing from ${file}.`);
      (sheets as Record<SheetName, unknown[]>)[name] = ExcelDataProvider.parseSheet(name, data, context);
    }
    return new ExcelDataProvider(sheets);
  }

  private static parseSheet(name: SheetName, data: Cell[][], context: PlaceholderContext): object[] {
    const schema = sheetSchemas[name] as Record<string, "text" | "number">;
    const [header = [], ...rows] = data;
    const columns = header.map(cellText);
    for (const column of Object.keys(schema)) {
      if (!columns.includes(column)) throw new TestDataError(`${name}: missing column "${column}".`);
    }

    const records: object[] = [];
    const keys = new Set<string>();
    rows.forEach((row, index) => {
      const excelRow = index + 2;
      const raw = Object.fromEntries(columns.map((column, i) => [column, cellText(row[i] ?? null)]));
      if (!raw.key) return;
      if (keys.has(raw.key)) throw new TestDataError(`${name} row ${excelRow}: duplicate key "${raw.key}".`);
      keys.add(raw.key);

      const record: Record<string, string | number> = {};
      for (const [column, type] of Object.entries(schema)) {
        const value = resolvePlaceholders(raw[column] ?? "", context);
        if (value === "") throw new TestDataError(`${name} row ${excelRow}: "${column}" is empty.`);
        if (type === "number") {
          const number = Number(value);
          if (!Number.isFinite(number))
            throw new TestDataError(`${name} row ${excelRow}: "${column}" is not a number (${value}).`);
          record[column] = number;
        } else {
          record[column] = value;
        }
      }
      records.push(record);
    });
    return records;
  }

  /** All records of a worksheet, in workbook order. */
  all<S extends SheetName>(sheet: S): readonly TestDataSheets[S][] {
    return this.sheets[sheet];
  }

  /** The record with this key; throws when it does not exist. */
  get<S extends SheetName>(sheet: S, key: string): TestDataSheets[S] {
    const record = this.sheets[sheet].find((row) => (row as { key: string }).key === key);
    if (!record) throw new TestDataError(`${sheet}: no row with key "${key}".`);
    return record;
  }

  /** Records whose `group` column matches (Routes and similar lookup sheets). */
  group<S extends SheetName>(sheet: S, group: string): readonly TestDataSheets[S][] {
    return this.sheets[sheet].filter((row) => (row as { group?: string }).group === group);
  }

  /** Paths of the Routes rows in a group. */
  routes(group: string): string[] {
    const paths = this.group("Routes", group).map((route) => route.path);
    if (paths.length === 0) throw new TestDataError(`Routes: no rows in group "${group}".`);
    return paths;
  }

  /** A value from the DemoFixtures sheet. */
  demo(key: string): string {
    return this.get("DemoFixtures", key).value;
  }
}
