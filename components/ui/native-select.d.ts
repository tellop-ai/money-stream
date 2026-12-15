/**
 * What `native-select.jsx` takes, for screens written in TypeScript.
 *
 * The kit's pieces are JavaScript, and TypeScript works out a JavaScript
 * piece's properties from the way it takes them apart, so it believes
 * `className` is required. This file says what the two pieces this app uses
 * really take: a `select`'s and an `option`'s own properties, every one
 * optional. It describes the pieces and changes nothing in them.
 */

import type { ComponentProps, JSX } from 'react';

export declare function NativeSelect(
  props: Omit<ComponentProps<'select'>, 'size'> & { readonly size?: 'default' | 'sm' },
): JSX.Element;
export declare function NativeSelectOption(props: ComponentProps<'option'>): JSX.Element;
