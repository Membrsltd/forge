// Typed references to the spacing and type tokens in tokens.css, for inline
// styles and components. Each value is a `var(--…)` reference, so the theme in
// tokens.css stays the single source of truth; test/tokens.test.ts checks
// that every name here is defined there.

const ref = <T extends string>(name: T) => `var(--${name})` as const;

/** The 4-px spacing scale: space[4] is 1rem. */
export const space = {
  0: ref("space-0"),
  1: ref("space-1"),
  2: ref("space-2"),
  3: ref("space-3"),
  4: ref("space-4"),
  5: ref("space-5"),
  6: ref("space-6"),
  7: ref("space-7"),
  8: ref("space-8"),
  10: ref("space-10"),
  12: ref("space-12"),
  16: ref("space-16"),
  20: ref("space-20"),
  24: ref("space-24"),
} as const;

/** Named spacing, for when a role reads better than a number. */
export const spaceAlias = {
  "2xs": ref("space-2xs"),
  xs: ref("space-xs"),
  sm: ref("space-sm"),
  md: ref("space-md"),
  lg: ref("space-lg"),
  xl: ref("space-xl"),
  section: ref("space-section"),
} as const;

/** The raw type scale (11 px to 36 px). Prefer `textRole` in new code. */
export const text = {
  "2xs": ref("text-2xs"),
  xs: ref("text-xs"),
  sm: ref("text-sm"),
  base: ref("text-base"),
  md: ref("text-md"),
  lg: ref("text-lg"),
  xl: ref("text-xl"),
  "2xl": ref("text-2xl"),
  "3xl": ref("text-3xl"),
  "4xl": ref("text-4xl"),
} as const;

const role = <T extends string>(name: T) =>
  ({ size: ref(`type-${name}-size`), leading: ref(`type-${name}-leading`) }) as const;

/** Size and line height that belong together, from caption to display. */
export const textRole = {
  caption: role("caption"),
  body: role("body"),
  lead: role("lead"),
  title: role("title"),
  heading: role("heading"),
  display: role("display"),
} as const;

export type SpaceStep = keyof typeof space;
export type SpaceAlias = keyof typeof spaceAlias;
export type TextStep = keyof typeof text;
export type TextRole = keyof typeof textRole;
