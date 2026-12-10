import type { Size } from './size';

/** Options every control takes. */
export interface BaseOptions {
  /** The control's id, for a label to point to. */
  id?: string;
  /**
   * Turns the control off.
   * @default false
   */
  disabled?: boolean;
}

/** How a button looks and what it does. */
export interface ButtonOptions extends BaseOptions {
  /** The words on the button. */
  label: string;
  /**
   * How big the button is, as **Size** says:
   *
   * - `small` for toolbars
   * - `large` for [the page's main action](https://example.com/actions)
   *
   * @default "medium"
   */
  size?: Size;
  /** Runs when the button is pressed. */
  onPress: (event: { shiftKey: boolean }) => void;
  /** Runs with the new value and the old one. */
  onChange?: (value: string, old?: string) => void;
  /**
   * The button's colour.
   * @deprecated Use `tone`.
   */
  color?: string;
  /**
   * How the button stands out.
   * @defaultValue `"plain"`
   */
  tone?: 'plain' | 'danger' | 'accent';
  /** @internal */
  secret?: number;
  /** Some <b>HTML</b>, shown as text, and a [link that runs code](javascript:alert(1)). */
  note?: string;
}

/** A theme's colours, and a button's tone. */
export type Theme = {
  /** The page's background. */
  background: string;
  text: string;
} & Pick<ButtonOptions, 'tone'>;
