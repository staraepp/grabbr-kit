/** Absolute path of the repo, baked in at build time for the "how to fix" instructions. */
declare const __GRABBR_REPO__: string;

declare module '*.module.css' {
  const classes: Readonly<Record<string, string>>;
  export default classes;
}
