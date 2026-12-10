export type { ButtonOptions as Options, Theme } from './options';
export type { Size } from './size';

/** Makes a button. */
export function button(label: string): string {
  return label;
}

export class Widget {
  name = 'widget';
}

export interface Nothing {}
