export type AppKey = "home" | "testcases" | "runs" | "subscriber" | "messages" | "brokers" | "variables" | "numberranges" | "cleanup" | "auditlog" | "activity" | "help";

export interface AppInfo {
  /** launchpad intent, e.g. "AEMSuiteTestRuns-display" */
  intent: string;
  icon: string;
  /** the role needed to open the app (the flag of the same name in the Home overview); null = everyone */
  role: "tester" | "configurator" | "operator" | null;
}

/** The apps of the suite - see Apps.js. */
declare const Apps: {
  APPS: Record<AppKey, AppInfo>;
  get(key: AppKey): AppInfo;
  byIntent(intent: string): AppKey | undefined;
};
export default Apps;
