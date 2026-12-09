/** Figures as the app prints them: `1,483`. */
export function formatFigure(value: number): string {
  return Math.round(value).toLocaleString('en-US')
}
