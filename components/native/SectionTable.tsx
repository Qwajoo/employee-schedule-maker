import { inline } from "@/components/Layout";

export type SectionTableData = {
  caption?: string;
  columns: string[];
  rows: Array<{ label: string; value: string; cells?: string[] } | string[]>;
};

/** Read an optional table off a content section (JSON imports are not typed per section). */
export function sectionTable(section: unknown): SectionTableData | undefined {
  const table = (section as { table?: SectionTableData } | undefined)?.table;
  return table && Array.isArray(table.columns) && Array.isArray(table.rows) ? table : undefined;
}

/** A table drawn from the section's own facts, so a long read has something to land on. */
export default function SectionTable({ table }: { table?: SectionTableData }) {
  if (!table) return null;
  const rows = table.rows.map((row) =>
    Array.isArray(row) ? row : Array.isArray(row.cells) ? row.cells : [row.label, row.value],
  );
  return (
    <div className="ss-scroll esm-section-table">
      <table className="esm-table">
        {table.caption ? <caption>{table.caption}</caption> : null}
        <thead>
          <tr>
            {table.columns.map((column) => (
              <th scope="col" key={column}>
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((cells) => (
            <tr key={cells[0]}>
              <th scope="row">{inline(cells[0])}</th>
              {cells.slice(1).map((cell, index) => (
                <td key={index}>{inline(cell)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
