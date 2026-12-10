/** What a widget is made with. */
export interface Options {
  /**
   * The widget's name.
   * @default "widget"
   */
  name?: string;
  /** How many to make. */
  count: number;
  /** @deprecated Use `count`. */
  size?: 'small' | 'large';
}

export const defaults: Options = { count: 1 };
