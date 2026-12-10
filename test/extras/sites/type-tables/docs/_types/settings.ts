/** A site's settings. */
export interface Settings {
  /** The site's name, as [the home page](/) shows it. */
  title: string;
  /**
   * How many pages a list shows.
   * @default 3
   */
  perPage?: 1 | 2 | 3;
}
