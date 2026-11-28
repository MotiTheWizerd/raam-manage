"use client";

import {
  ChevronDown,
  ChevronsUpDown,
  ChevronUp,
  type LucideIcon,
} from "lucide-react";
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { cn } from "@/lib/cn";

/**
 * A read-only, Excel-looking data grid: grey sticky header, full gridlines,
 * row numbers down the (RTL) start edge with a sticky first column, and
 * click + arrow-key cell selection. Built to feel familiar to non-technical
 * staff who live in spreadsheets — not an editable sheet.
 *
 * Generic over the row type; columns describe how to render each cell. Sorting
 * is optional and page-controlled (pass sortKey/sortDir/onSort).
 *
 * Performance: the table and each body row are memoised, so pass a stable
 * `columns` array (useMemo) and stable callbacks (useCallback) — then a cell
 * click re-renders only the row losing and the row gaining the selection, and
 * a parent re-render that doesn't change the rows renders nothing here.
 */

export type SheetColumn<T> = {
  /** Stable identifier — also the default sort key. */
  key: string;
  /** Column header content (usually a Hebrew label). */
  header: ReactNode;
  /** Cell content; defaults to String(row[key]) when omitted. */
  render?: (row: T, rowIndex: number) => ReactNode;
  /** Horizontal alignment of the cell content. */
  align?: "start" | "center" | "end";
  /** Optional fixed width (e.g. "8rem" or 120). */
  width?: number | string;
  /** Cap how wide the column grows; content wraps instead of stretching. */
  maxWidth?: number | string;
  /** Extra classes for the body cells in this column. */
  cellClassName?: string;
  /** When true (and onSort is provided), the header is a sort button. */
  sortable?: boolean;
};

export type SheetSortDir = "asc" | "desc";

type Props<T> = {
  columns: SheetColumn<T>[];
  rows: T[];
  rowKey: (row: T, index: number) => string | number;
  /** Active sort column key, for the header indicator. */
  sortKey?: string;
  sortDir?: SheetSortDir;
  /** Called when a sortable header is clicked. */
  onSort?: (key: string) => void;
  /** Wrapper classes (e.g. max-height for the scroll area). */
  className?: string;
  /** Shown when there are no rows. */
  emptyText?: string;
  /**
   * Rows whose content is taller than this (px) collapse to it with a fade and
   * a one-click expand toggle. Set to 0 to disable clamping. Default 100.
   */
  maxCellHeight?: number;
  /**
   * Optional full-width panel rendered in an extra row directly under a row —
   * e.g. an inline editor. Return null/undefined for rows with no expansion.
   * The extra row has no selectable cells, so keyboard navigation is unaffected.
   */
  renderRowExpansion?: (row: T, rowIndex: number) => ReactNode;
};

/** What rowKey returns — the stable identity selection/expansion track by. */
type RowId = string | number;

// True when any cell in the row is taller than the clamp. scrollHeight reports
// the FULL content height regardless of the clamp, so this stays correct
// whether the row is currently collapsed or expanded.
function rowOverflows(tr: HTMLTableRowElement, maxCellHeight: number): boolean {
  for (const el of tr.querySelectorAll<HTMLElement>("[data-sheet-cell]")) {
    if (el.scrollHeight - maxCellHeight > 1) return true;
  }
  return false;
}

const ALIGN_CLASS: Record<NonNullable<SheetColumn<unknown>["align"]>, string> = {
  start: "text-start",
  center: "text-center",
  end: "text-end",
};

// The grid is a forced "light island" — white cells, grey header, dark text —
// in BOTH themes, so it always reads like a real Excel sheet (Moti's call).
const CELL_BORDER = "border-b border-e border-zinc-300";
const HEADER_BG = "bg-zinc-100";

function SheetTableInner<T>({
  columns,
  rows,
  rowKey,
  sortKey,
  sortDir,
  onSort,
  className,
  emptyText = "אין נתונים להצגה",
  maxCellHeight = 100,
  renderRowExpansion,
}: Props<T>) {
  // Selected cell as [row id, colIndex]; null = nothing selected. Tracked by
  // row id (not index) so it stays on the same row when rows are filtered or
  // re-sorted.
  const [selected, setSelected] = useState<{ id: RowId; c: number } | null>(
    null
  );
  // Rows tall enough to be clamped, and which of those the user has opened —
  // also by row id, so after filtering they never point at the wrong row.
  const [overflowing, setOverflowing] = useState<Set<RowId>>(() => new Set());
  const [expanded, setExpanded] = useState<Set<RowId>>(() => new Set());
  const scrollRef = useRef<HTMLDivElement>(null);
  const selectedCellRef = useRef<HTMLTableCellElement>(null);

  const colCount = columns.length;
  const rowCount = rows.length;
  const clampEnabled = maxCellHeight > 0;

  const toggleExpand = useCallback((id: RowId) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  // Each row measures itself (see SheetRow) and reports here. A report that
  // changes nothing returns the same Set, so React bails out without rendering.
  const setRowOverflow = useCallback((id: RowId, over: boolean) => {
    setOverflowing((prev) => {
      if (prev.has(id) === over) return prev;
      const next = new Set(prev);
      if (over) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  const selectCell = useCallback((id: RowId, c: number) => {
    setSelected((prev) =>
      prev?.id === id && prev.c === c ? prev : { id, c }
    );
    // Focus the grid so arrow-key nav works even after clicking a cell that
    // contains a link.
    scrollRef.current?.focus({ preventScroll: true });
  }, []);

  // Keyboard navigation. In RTL the columns run right-to-left, so the visual
  // ArrowRight moves toward column 0 and ArrowLeft toward the last column.
  const onKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (!selected) return;
      // Don't hijack arrow keys while typing in a field — e.g. the inline row
      // editor rendered in a row expansion lives inside this same container, so
      // its input keystrokes bubble up here.
      if (
        (e.target as HTMLElement).closest(
          "input, textarea, select, [contenteditable=true]"
        )
      ) {
        return;
      }
      let r = rows.findIndex((row, i) => rowKey(row, i) === selected.id);
      // The selected row was filtered out — nothing to move from.
      if (r === -1) return;
      let c = selected.c;
      switch (e.key) {
        case "ArrowUp":
          r -= 1;
          break;
        case "ArrowDown":
          r += 1;
          break;
        case "ArrowRight":
          c -= 1;
          break;
        case "ArrowLeft":
          c += 1;
          break;
        default:
          return;
      }
      e.preventDefault();
      r = Math.max(0, Math.min(rowCount - 1, r));
      c = Math.max(0, Math.min(colCount - 1, c));
      setSelected({ id: rowKey(rows[r], r), c });
    },
    [selected, rows, rowKey, rowCount, colCount]
  );

  // Keep the selected cell in view as it moves under the sticky header/column.
  useEffect(() => {
    selectedCellRef.current?.scrollIntoView({
      block: "nearest",
      inline: "nearest",
    });
  }, [selected]);

  // The header only changes with the columns or the sort indicator — not on
  // every selection / overflow update.
  const header = useMemo(
    () => (
      <thead>
        <tr>
          {/* Corner cell above the row numbers. */}
          <th
            className={cn(
              "sticky start-0 top-0 z-30 w-5 min-w-5",
              CELL_BORDER,
              HEADER_BG
            )}
          />
          {columns.map((col) => {
            const active = sortKey === col.key;
            const Icon: LucideIcon = active
              ? sortDir === "desc"
                ? ChevronDown
                : ChevronUp
              : ChevronsUpDown;
            const canSort = col.sortable && onSort;
            return (
              <th
                key={col.key}
                style={col.width ? { width: col.width } : undefined}
                className={cn(
                  "sticky top-0 z-20 px-0 py-0 text-xs font-semibold uppercase tracking-wide text-zinc-600",
                  CELL_BORDER,
                  HEADER_BG,
                  ALIGN_CLASS[col.align ?? "start"]
                )}
              >
                {canSort ? (
                  <button
                    type="button"
                    onClick={() => onSort(col.key)}
                    className={cn(
                      "inline-flex w-full items-center gap-1.5 px-3 py-2 transition-colors hover:bg-zinc-200",
                      col.align === "center" && "justify-center",
                      col.align === "end" && "justify-end"
                    )}
                  >
                    <span>{col.header}</span>
                    <Icon
                      size={12}
                      aria-hidden="true"
                      className={cn("shrink-0", active ? "opacity-90" : "opacity-40")}
                    />
                  </button>
                ) : (
                  <div className="px-3 py-2">{col.header}</div>
                )}
              </th>
            );
          })}
        </tr>
      </thead>
    ),
    [columns, sortKey, sortDir, onSort]
  );

  if (rowCount === 0) {
    return (
      <div className="rounded-lg border border-dashed border-black/10 p-8 text-center text-sm opacity-60 dark:border-white/10">
        {emptyText}
      </div>
    );
  }

  return (
    <div
      ref={scrollRef}
      tabIndex={0}
      onKeyDown={onKeyDown}
      className={cn(
        "overflow-auto rounded-lg border border-zinc-300 bg-white text-zinc-900 outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40",
        className
      )}
    >
      <table className="border-separate border-spacing-0 text-sm">
        {header}
        <tbody>
          {rows.map((row, r) => {
            const id = rowKey(row, r);
            return (
              <SheetRow
                key={id}
                row={row}
                rowIndex={r}
                rowId={id}
                columns={columns}
                maxCellHeight={maxCellHeight}
                isOverflowing={clampEnabled && overflowing.has(id)}
                isExpanded={expanded.has(id)}
                selectedCol={selected?.id === id ? selected.c : null}
                selectedCellRef={selectedCellRef}
                onSelectCell={selectCell}
                onToggleExpand={toggleExpand}
                onOverflowChange={setRowOverflow}
                renderRowExpansion={renderRowExpansion}
              />
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// memo() drops the generic parameter; the cast restores it for callers.
export const SheetTable = memo(SheetTableInner) as typeof SheetTableInner;

type SheetRowProps<T> = {
  row: T;
  rowIndex: number;
  rowId: RowId;
  columns: SheetColumn<T>[];
  maxCellHeight: number;
  isOverflowing: boolean;
  isExpanded: boolean;
  /** Column index of the selected cell when it is in THIS row, else null. */
  selectedCol: number | null;
  selectedCellRef: RefObject<HTMLTableCellElement | null>;
  onSelectCell: (id: RowId, c: number) => void;
  onToggleExpand: (id: RowId) => void;
  onOverflowChange: (id: RowId, overflowing: boolean) => void;
  renderRowExpansion?: (row: T, rowIndex: number) => ReactNode;
};

// One body row (plus its optional expansion row). Memoised: every prop is a
// primitive or stable, so it re-renders only when its own data, position,
// clamp state or selection changes.
function SheetRowInner<T>({
  row,
  rowIndex,
  rowId,
  columns,
  maxCellHeight,
  isOverflowing,
  isExpanded,
  selectedCol,
  selectedCellRef,
  onSelectCell,
  onToggleExpand,
  onOverflowChange,
  renderRowExpansion,
}: SheetRowProps<T>) {
  const trRef = useRef<HTMLTableRowElement>(null);
  const clampEnabled = maxCellHeight > 0;
  const clamp = clampEnabled && isOverflowing && !isExpanded;

  // Overflow check for THIS row only: once before paint when it mounts or its
  // content changes, then again only when its box actually resizes (column
  // re-flow after filtering, window resize, wrapping) — never on a plain
  // re-render, and never by scanning the whole table.
  useLayoutEffect(() => {
    const tr = trRef.current;
    if (!tr || !clampEnabled) return;
    const check = () => onOverflowChange(rowId, rowOverflows(tr, maxCellHeight));
    check();
    const ro = new ResizeObserver(check);
    ro.observe(tr);
    return () => ro.disconnect();
  }, [row, columns, rowId, clampEnabled, maxCellHeight, onOverflowChange]);

  const expansion = renderRowExpansion?.(row, rowIndex);
  return (
    <>
      <tr ref={trRef} className="group">
        {/* Row number — sticky grey header column, like Excel. Doubles as
            the expand toggle when the row is clamped. */}
        <td
          className={cn(
            "sticky start-0 z-10 select-none px-1 py-2 align-top text-center text-xs tabular-nums text-zinc-500",
            CELL_BORDER,
            HEADER_BG
          )}
        >
          <div className="flex flex-col items-center gap-0.5">
            <span>{rowIndex + 1}</span>
            {isOverflowing && (
              <button
                type="button"
                onClick={() => onToggleExpand(rowId)}
                aria-label={isExpanded ? "כווץ שורה" : "הרחב שורה"}
                aria-expanded={isExpanded}
                title={isExpanded ? "כווץ" : "הצג הכול"}
                className="inline-flex h-5 w-5 items-center justify-center rounded text-zinc-500 transition-colors hover:bg-zinc-200 hover:text-zinc-800"
              >
                {isExpanded ? (
                  <ChevronUp size={14} />
                ) : (
                  <ChevronDown size={14} />
                )}
              </button>
            )}
          </div>
        </td>
        {columns.map((col, c) => {
          const isSelected = selectedCol === c;
          const content = col.render
            ? col.render(row, rowIndex)
            : String((row as Record<string, unknown>)[col.key] ?? "");
          return (
            <td
              key={col.key}
              ref={isSelected ? selectedCellRef : undefined}
              onClick={() => onSelectCell(rowId, c)}
              className={cn(
                "bg-white px-3 py-2 align-top transition-colors group-hover:bg-zinc-50",
                CELL_BORDER,
                ALIGN_CLASS[col.align ?? "start"],
                col.cellClassName,
                isSelected &&
                  "bg-blue-50 ring-2 ring-inset ring-blue-500 group-hover:bg-blue-50"
              )}
            >
              <div
                data-sheet-cell
                className={cn(
                  "relative break-words",
                  clamp && "overflow-hidden"
                )}
                style={{
                  ...(col.maxWidth ? { maxWidth: col.maxWidth } : null),
                  ...(clamp ? { maxHeight: maxCellHeight } : null),
                }}
              >
                {content}
                {clamp && (
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 h-6 bg-gradient-to-t from-white to-transparent group-hover:from-zinc-50" />
                )}
              </div>
            </td>
          );
        })}
      </tr>
      {expansion != null && (
        <tr>
          <td
            colSpan={columns.length + 1}
            className={cn("border-b border-e border-zinc-300 bg-white p-0")}
          >
            {expansion}
          </td>
        </tr>
      )}
    </>
  );
}

const SheetRow = memo(SheetRowInner) as typeof SheetRowInner;
