import Controller from "sap/ui/core/mvc/Controller";
import JSONModel from "sap/ui/model/json/JSONModel";
import ODataModel from "sap/ui/model/odata/v4/ODataModel";
import ResourceBundle from "sap/base/i18n/ResourceBundle";
import ResourceModel from "sap/ui/model/resource/ResourceModel";
import DateFormat from "sap/ui/core/format/DateFormat";
import MessageBox from "sap/m/MessageBox";
import MessageToast from "sap/m/MessageToast";
import Event from "sap/ui/base/Event";
import Control from "sap/ui/core/Control";
import Actions from "com/aem/suite/activity/shared/Actions";
import Help from "com/aem/suite/activity/shared/Help";
import Navigation from "com/aem/suite/activity/shared/Navigation";

const { errorText, invokeAction } = Actions;

/** how often the page asks the server while it is visible and not paused */
const REFRESH_MS = 5000;

interface SubscriptionActivity {
  subscriptionId: string | null;
  owner: string;
  ownerName: string | null;
  brokerName: string | null;
  sourceType: string;
  source: string;
  state: "CONNECTING" | "ACTIVE" | "THROTTLED";
  startedAt: string;
  messageCount: number;
  bytes: number | string;
  dropped: number;
  messagesPerSecond: number | string;
  lastMessageAt: string | null;
  lastHeartbeatAt: string | null;
  idleClosesAt: string | null;
  statusMessage: string | null;
}

interface RunActivity {
  runId: string;
  summary: string | null;
  startedBy: string | null;
  startedByName: string | null;
  startedAt: string | null;
  total: number;
  done: number;
  passed: number;
  failed: number;
  skipped: number;
  messagesPerSecond: number | string;
  brokers: string | null;
}

/** ActivityService.overview() - Int64 and Decimal come as strings */
interface Activity {
  at: string;
  startedAt: string;
  uptimeSeconds: number;
  heapUsedBytes: number | string;
  heapTotalBytes: number | string;
  rssBytes: number | string;
  webSocketConnections: number | null;
  maxSubscriptionsPerUser: number;
  maxMessagesPerSecond: number;
  maxBytesPerSecond: number | string;
  idleTimeoutSeconds: number;
  consumeIdleTimeoutSeconds: number;
  heldPayloadBytes: number | string;
  maxHeldPayloadBytes: number | string;
  maxActiveRuns: number;
  maxActiveRunsPerUser: number;
  subscriptionMessagesPerSecond: number | string;
  runMessagesPerSecond: number | string;
  subscriptions: SubscriptionActivity[];
  runs: RunActivity[];
}

const time = DateFormat.getTimeInstance({ style: "medium" });
const dateTime = DateFormat.getDateTimeInstance({ style: "medium" });
const relative = DateFormat.getDateTimeInstance({ relative: true, relativeScale: "auto", relativeStyle: "short" });

/** 1536 -> "1.5 KB" */
export function formatBytes(value: number | string | null | undefined): string {
  let n = Number(value ?? 0);
  const units = ["B", "KB", "MB", "GB"];
  let unit = 0;
  while (n >= 1024 && unit < units.length - 1) {
    n /= 1024;
    unit++;
  }
  return `${unit === 0 ? n : n.toFixed(1)} ${units[unit]}`;
}

/** 3725 -> "1 h 2 min", 45 -> "45 s" */
export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  if (s < 60) return `${s} s`;
  const min = Math.floor(s / 60);
  if (min < 60) return s % 60 ? `${min} min ${s % 60} s` : `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h ${min % 60} min`;
  return `${Math.floor(h / 24)} d ${h % 24} h`;
}

/**
 * @namespace com.aem.suite.activity.controller
 */
export default class Main extends Controller {
  private act: JSONModel;
  private timer?: ReturnType<typeof setInterval>;
  private loading = false;
  private readonly onVisibility = (): void => {
    if (!document.hidden) void this.load();
  };

  public onInit(): void {
    this.act = new JSONModel({ paused: false, summary: [], subscriptions: [], runs: [], error: null, updatedText: "" });
    this.getView()!.setModel(this.act, "act");
    document.addEventListener("visibilitychange", this.onVisibility);
    this.timer = setInterval(() => {
      if (!document.hidden && !this.act.getProperty("/paused")) void this.load();
    }, REFRESH_MS);
    void this.load();
  }

  public onExit(): void {
    clearInterval(this.timer);
    document.removeEventListener("visibilitychange", this.onVisibility);
  }

  // ---------------------------------------------------------------- loading

  private odata(): ODataModel {
    return this.getOwnerComponent()!.getModel() as ODataModel;
  }

  private t(key: string, args?: unknown[]): string {
    const bundle = (this.getOwnerComponent()!.getModel("i18n") as ResourceModel).getResourceBundle() as ResourceBundle;
    return bundle.getText(key, args as string[]) ?? key;
  }

  /** One call for the whole page; a refresh still in flight is not started twice. */
  private async load(): Promise<void> {
    if (this.loading) return;
    this.loading = true;
    const binding = this.odata().bindContext("/overview()");
    try {
      const activity = (await binding.requestObject()) as Activity;
      this.show(activity);
      this.act.setProperty("/error", null);
    } catch (e) {
      this.act.setProperty("/error", this.t("view.loadError", [errorText(e)]));
    } finally {
      binding.destroy();
      this.loading = false;
    }
  }

  private show(a: Activity): void {
    const now = new Date(a.at).getTime();
    const ago = (iso: string | null): string => (iso ? relative.format(new Date(iso)) : "");
    const since = (iso: string | null): number => (iso ? (now - new Date(iso).getTime()) / 1000 : 0);
    const rate = (v: number | string): string => this.t("summary.perSecond", [Number(v).toFixed(1)]);

    const subscriptions = a.subscriptions.map((s) => ({
      ...s,
      user: s.owner,
      userName: s.ownerName || s.owner,
      brokerName: s.brokerName ?? "",
      sourceText: `${this.t("sourceType." + s.sourceType)}: ${s.source}`,
      stateText: this.t("state." + s.state),
      stateState: s.state === "ACTIVE" ? "Success" : s.state === "THROTTLED" ? "Warning" : "Information",
      stateIcon: s.state === "ACTIVE" ? "sap-icon://status-positive" : s.state === "THROTTLED" ? "sap-icon://alert" : "sap-icon://synchronize",
      // a status that is over (rate back to normal) is not worth a line once the subscription is active again
      statusMessage: s.state === "THROTTLED" ? s.statusMessage : null,
      messagesText: this.t("sub.messagesLine", [s.messageCount, formatBytes(s.bytes)]),
      droppedText: this.t("sub.dropped", [s.dropped]),
      rateText: rate(s.messagesPerSecond),
      runningText: formatDuration(since(s.startedAt)),
      startedText: time.format(new Date(s.startedAt)),
      lastMessageText: s.lastMessageAt ? this.t("sub.lastMessage", [ago(s.lastMessageAt)]) : this.t("sub.noMessage"),
      heartbeatText: s.lastHeartbeatAt ? this.t("sub.heartbeat", [ago(s.lastHeartbeatAt), ago(s.idleClosesAt)]) : ""
    }));

    const runs = a.runs.map((r) => {
      const percent = r.total ? Math.round((r.done / r.total) * 100) : 0;
      return {
        ...r,
        user: r.startedBy ?? "",
        userName: r.startedByName || r.startedBy || "",
        summary: r.summary || r.runId,
        percent,
        progressText: this.t("run.progress", [r.done, r.total]),
        progressState: r.failed ? "Error" : "Success",
        countsText: this.t("run.counts", [r.passed, r.failed, r.skipped]),
        rateText: rate(r.messagesPerSecond),
        runningText: formatDuration(since(r.startedAt)),
        startedText: r.startedAt ? time.format(new Date(r.startedAt)) : ""
      };
    });

    const perUser = new Map<string, number>();
    for (const s of a.subscriptions) perUser.set(s.owner, (perUser.get(s.owner) ?? 0) + 1);
    const busiest = Math.max(0, ...perUser.values());

    const summary = [
      {
        title: this.t("summary.totals"),
        figures: [
          { label: this.t("summary.subscriptions"), value: String(a.subscriptions.length) },
          { label: this.t("summary.subscriptionRate"), value: rate(a.subscriptionMessagesPerSecond) },
          { label: this.t("summary.runs"), value: String(a.runs.length) },
          { label: this.t("summary.runRate"), value: rate(a.runMessagesPerSecond) }
        ]
      },
      {
        title: this.t("summary.limits"),
        figures: [
          { label: this.t("summary.subscriptionsPerUser"), value: this.t("summary.subscriptionsPerUserValue", [a.maxSubscriptionsPerUser, busiest]) },
          { label: this.t("summary.held"), value: this.t("summary.heldValue", [formatBytes(a.heldPayloadBytes), formatBytes(a.maxHeldPayloadBytes)]) },
          { label: this.t("summary.activeRuns"), value: this.t("summary.activeRunsValue", [a.runs.length, a.maxActiveRuns, a.maxActiveRunsPerUser]) },
          { label: this.t("summary.rateLimit"), value: this.t("summary.rateLimitValue", [a.maxMessagesPerSecond, formatBytes(a.maxBytesPerSecond)]) },
          { label: this.t("summary.idle"), value: this.t("summary.idleValue", [formatDuration(a.idleTimeoutSeconds), formatDuration(a.consumeIdleTimeoutSeconds)]) }
        ]
      },
      {
        title: this.t("summary.server"),
        figures: [
          { label: this.t("summary.uptime"), value: this.t("summary.uptimeValue", [formatDuration(a.uptimeSeconds), dateTime.format(new Date(a.startedAt))]) },
          { label: this.t("summary.heap"), value: this.t("summary.heapValue", [formatBytes(a.heapUsedBytes), formatBytes(a.heapTotalBytes)]) },
          { label: this.t("summary.rss"), value: formatBytes(a.rssBytes) },
          { label: this.t("summary.webSockets"), value: a.webSocketConnections === null ? this.t("summary.unknown") : String(a.webSocketConnections) }
        ]
      }
    ];

    this.act.setProperty("/summary", summary);
    this.act.setProperty("/subscriptions", subscriptions);
    this.act.setProperty("/runs", runs);
    this.act.setProperty("/subscriptionsTitle", this.t("subscriptions.title", [subscriptions.length]));
    this.act.setProperty("/runsTitle", this.t("runs.title", [runs.length]));
    this.act.setProperty("/stoppableSubscriptions", subscriptions.filter((s) => s.subscriptionId).length);
    this.updatedText(a.at);
  }

  private updatedText(at?: string): void {
    if (at) this.act.setProperty("/at", at);
    const last = this.act.getProperty("/at") as string | undefined;
    if (!last) return;
    const text = time.format(new Date(last));
    this.act.setProperty("/updatedText", this.t(this.act.getProperty("/paused") ? "view.updatedPaused" : "view.updated", [text]));
  }

  // ---------------------------------------------------------------- toolbar

  public onRefresh(): void {
    void this.load();
  }

  public onPause(): void {
    // the toggle button wrote /paused already
    this.updatedText();
    if (!this.act.getProperty("/paused")) void this.load();
  }

  public onHelp(): void {
    Help.open();
  }

  // ---------------------------------------------------------------- stop

  private rowOf<T>(event: Event): T {
    return ((event.getSource() as Control).getBindingContext("act")!.getObject() as T);
  }

  /** Asks first; runs the stop, shows the outcome and loads the page again. */
  private confirmStop(text: string, stop: () => Promise<string>): void {
    MessageBox.warning(text, {
      title: this.t("confirm.title"),
      actions: [this.t("confirm.stop"), MessageBox.Action.CANCEL],
      emphasizedAction: this.t("confirm.stop"),
      onClose: async (action: string | null) => {
        if (action !== this.t("confirm.stop")) return;
        try {
          MessageToast.show(await stop());
        } catch (e) {
          MessageBox.error(errorText(e));
        }
        void this.load();
      }
    });
  }

  public onStopSubscription(event: Event): void {
    const s = this.rowOf<{ subscriptionId: string; userName: string; sourceText: string }>(event);
    this.confirmStop(this.t("confirm.subscription", [s.userName, s.sourceText]), async () => {
      const r = await invokeAction<{ value: boolean }>(this.odata(), "/stopSubscription(...)", { subscriptionId: s.subscriptionId });
      return this.t(r.value ? "done.subscription" : "done.subscriptionGone");
    });
  }

  public onStopRun(event: Event): void {
    const r = this.rowOf<{ runId: string; userName: string; summary: string }>(event);
    this.confirmStop(this.t("confirm.run", [r.summary, r.userName]), async () => {
      const res = await invokeAction<{ value: boolean }>(this.odata(), "/stopRun(...)", { runId: r.runId });
      return this.t(res.value ? "done.run" : "done.runGone");
    });
  }

  public onStopAllSubscriptions(): void {
    const count = this.act.getProperty("/stoppableSubscriptions") as number;
    this.confirmStop(this.t("confirm.allSubscriptions", [count]), async () => {
      const res = await invokeAction<{ value: number }>(this.odata(), "/stopAllSubscriptions(...)");
      return this.t("done.allSubscriptions", [res.value]);
    });
  }

  public onStopAllRuns(): void {
    const count = (this.act.getProperty("/runs") as unknown[]).length;
    this.confirmStop(this.t("confirm.allRuns", [count]), async () => {
      const res = await invokeAction<{ value: number }>(this.odata(), "/stopAllRuns(...)");
      return this.t("done.allRuns", [res.value]);
    });
  }

  public onOpenRun(event: Event): void {
    const r = this.rowOf<{ runId: string }>(event);
    Navigation.toApp({ app: "runs", path: `TestRuns(${r.runId})`, newTab: true });
  }
}
