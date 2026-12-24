/** Imported as plain text (esbuild `text` loader, Vitest files-as-text plugin). */
declare module '*.sql' {
  const sqlText: string;
  export default sqlText;
}
/** A script shipped inside a built-in skill: agents run it, the server never does. */
declare module '*.skill.mjs' {
  const scriptText: string;
  export default scriptText;
}
