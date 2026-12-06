// hdb (the HANA driver of @cap-js/hana) ships no types; the cutover scripts wrap it in hana.ts
declare module 'hdb' {
  const hdb: { createClient(options: Record<string, unknown>): any }
  export default hdb
}
