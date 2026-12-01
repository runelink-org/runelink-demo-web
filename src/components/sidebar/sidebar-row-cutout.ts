/**
 * An opaque background that matches a row's, for an avatar's cutout. Rows
 * tint the sidebar, which this layers the same way.
 */
export function sidebarRowCutoutClassName(isSelected: boolean): string {
  return isSelected
    ? "bg-sidebar bg-linear-to-r from-primary/12 to-primary/12 dark:from-muted dark:to-muted"
    : "bg-sidebar group-hover:bg-linear-to-r group-hover:from-primary/6 group-hover:to-primary/6 dark:group-hover:from-muted/60 dark:group-hover:to-muted/60";
}
