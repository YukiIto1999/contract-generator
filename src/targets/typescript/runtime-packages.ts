/** npm packages that generated TypeScript imports and the consuming application installs at the generator's exact versions */
export const typescriptRuntimePackages = [
  "ts-results-es",
  "lossless-json",
  "@scure/base",
  "@streamparser/json",
  "re2js",
] as const;

/** Name of one runtime package of generated TypeScript */
export type TypescriptRuntimePackage = (typeof typescriptRuntimePackages)[number];
