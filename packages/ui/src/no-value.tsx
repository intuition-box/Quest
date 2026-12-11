export interface NoValueProps {
  /**
   * What a screen reader says in the dash's place. "None" when there is no
   * value; "Unknown" or "Loading" when there is one that can't be shown yet.
   */
  label?: string;
}

/**
 * Stands in a table cell or a figure where a value would be: a dash people
 * see, and a word a screen reader says, since screen readers misread a dash
 * or skip it. The only place the app shows a dash.
 */
export function NoValue({ label = "None" }: NoValueProps) {
  return (
    <>
      <span aria-hidden>—</span>
      <span className="sr-only">{label}</span>
    </>
  );
}
