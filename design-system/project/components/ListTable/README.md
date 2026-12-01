# ListTable

The list view for every record type (People, Families, Events, Places, ...):
a dense, sortable table of thousands of rows, one row per record.

- Rows are 28px with `text-sm` text; keep them dense. Every column sorts:
  click its header (an arrow in `gc-accent` shows which and which way).
- Even rows get `gc-surface-alt`; the row under the pointer gets a light
  blue tint; the selected row is `gc-selection` with `gc-on-accent` text,
  and its details open beside the list.
- Columns use Gramps' own names (Name, Gramps ID, Birth date). Secondary
  columns such as the Gramps ID may use `gc-text-muted`.
- Headers stay visible while scrolling; column widths can be dragged and
  are remembered per browser.

Static rendition of the app's DataTable (`app/src/components/DataTable.tsx`).
The app's header and hover use Mantine's gray steps, close to the
`gc-surface-alt` and `gc-brand-0` used here.
