import MessageBox from "sap/m/MessageBox";
import MessageToast from "sap/m/MessageToast";
import ResponsivePopover from "sap/m/ResponsivePopover";
import List from "sap/m/List";
import { ListBase$ItemPressEvent } from "sap/m/ListBase";
import StandardListItem from "sap/m/StandardListItem";
import Text from "sap/m/Text";
import Event from "sap/ui/base/Event";
import Control from "sap/ui/core/Control";
import Element from "sap/ui/core/Element";
import View from "sap/ui/core/mvc/View";
import JSONModel from "sap/ui/model/json/JSONModel";
import Context from "sap/ui/model/odata/v4/Context";
import ODataModel from "sap/ui/model/odata/v4/ODataModel";
import { ValueState } from "sap/ui/core/library";
import CodeEditor from "sap/ui/codeeditor/CodeEditor";
import Actions from "com/aem/suite/testcases/shared/Actions";
import Files from "com/aem/suite/testcases/shared/Files";
import JsonTemplate from "./JsonTemplate";
import TemplateCompleter from "./TemplateCompleter";
import { textsOf } from "./i18n";

/** The template expressions of the help popover; the explanations are texts of the bundle (payload.help.<n>). */
const HELP = [
  "{{name}}",
  "{{uuid}}",
  "{{newUuid}}",
  "{{now}}",
  "{{timestamp}}",
  "{{date}}",
  "{{randomInt(1,100)}}",
  "{{numberRange.ORDERS}}",
  "{{numberRange.ORDERS as orderNo}}",
  "{{faker.person.fullName}}",
  "{{faker.number.int(1,100)}}",
  "{{broker.name}}",
  "{{broker.msgVpn}}",
  "{{broker.id}}"
];
/** One popover per view: it is a dependent of the view and is destroyed with it (e.g. when the app is closed in the launchpad). */
const POPOVER = "aemPayloadHelp";

function viewOf(control: Element): View | undefined {
  let parent: Element | null = control;
  while (parent && !(parent instanceof View)) {
    parent = parent.getParent() as Element | null;
  }
  return parent ?? undefined;
}

function getHelpPopover(source: Element): ResponsivePopover {
  const view = viewOf(source);
  const existing = view?.getDependents().find((d) => (d as Element).data(POPOVER) === true);
  if (existing) {
    return existing as ResponsivePopover;
  }
  const t = textsOf(source);
  const list = new List({
    // setters: values like {{uuid}} must not be parsed as bindings
    items: HELP.map((expr, i) => new StandardListItem({ type: "Active" }).setTitle(expr).setDescription(t(`payload.help.${i + 1}`))),
    itemPress: (e: ListBase$ItemPressEvent) => {
      const expr = (e.getParameter("listItem") as StandardListItem).getTitle();
      navigator.clipboard.writeText(expr).then(
        () => MessageToast.show(t("payload.copied", [expr])),
        () => MessageToast.show(expr)
      );
    }
  });
  const helpPopover = new ResponsivePopover({
    title: t("payload.helpTitle"),
    placement: "Bottom",
    contentWidth: "28rem",
    content: [
      new Text()
        .setText(t("payload.helpIntro"))
        .addStyleClass("sapUiSmallMargin"),
      list
    ]
  });
  helpPopover.data(POPOVER, true);
  view?.addDependent(helpPopover);
  return helpPopover;
}

/** The texts of the status line - from the bundle, or passed in by the binding (the formatters have no models). */
interface StatusTexts {
  valid: string;
  empty: string;
  /** with {0} = the parser's message */
  invalid: string;
  /** a payload that is not JSON, with {0} = the content type */
  other: string;
}

/** What the status line says about a payload - decided once, for the bindings and while typing. */
function status(text: string | null | undefined, texts?: StatusTexts, contentType?: string | null): { text: string; state: ValueState; icon: string } {
  // only JSON is checked as JSON: a text or XML payload is sent as it is (the server checks the same way)
  const checked = !contentType || /json/i.test(contentType);
  if (!checked) {
    return { text: !texts ? "" : texts.other.replace("{0}", contentType || ""), state: ValueState.None, icon: "sap-icon://document-text" };
  }
  const err = JsonTemplate.validate(text);
  return {
    text: !texts ? "" : err ? texts.invalid.replace("{0}", err) : text && text.trim() ? texts.valid : texts.empty,
    state: err ? ValueState.Error : ValueState.Success,
    icon: err ? "sap-icon://error" : "sap-icon://sys-enter-2"
  };
}

function megabytes(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * The payload the status is about: what is being typed (aem>/typedPayload, set while typing - the payload binding
 * is only updated when the editor loses the focus), else the bound payload.
 */
function current(bound?: string | null, typed?: string | null): string | null | undefined {
  return typed !== null && typed !== undefined ? typed : bound;
}

export default {
  // formatters of the status line: parts [payload, aem>/typedPayload] (+ the three texts for statusText)
  statusText(bound?: string | null, typed?: string | null, contentType?: string | null, valid = "", empty = "", invalid = "", other = ""): string {
    return status(current(bound, typed), { valid, empty, invalid, other }, contentType).text;
  },

  statusState(bound?: string | null, typed?: string | null, contentType?: string | null): ValueState {
    return status(current(bound, typed), undefined, contentType).state;
  },

  statusIcon(bound?: string | null, typed?: string | null, contentType?: string | null): string {
    return status(current(bound, typed), undefined, contentType).icon;
  },

  onLiveChange(event: Event<{ value: string }>): void {
    ((event.getSource() as Control).getModel("aem") as JSONModel).setProperty("/typedPayload", event.getParameter("value"));
  },

  /** The editor got its test case: from now on {{ suggests variables, built-ins, number ranges and faker.js. */
  onEditorContext(event: Event): void {
    TemplateCompleter.attach(event.getSource() as CodeEditor);
  },

  onHelp(event: Event): void {
    const source = event.getSource() as Control;
    getHelpPopover(source).openBy(source);
  },

  /**
   * Replaces the payload by the text of a JSON file (e.g. "Download JSON" of the Live Subscriber) - no copy and paste
   * of large payloads. A file above the server's limit (TestService.runLimits) is refused here, before it is sent.
   */
  async onUpload(event: Event): Promise<void> {
    const button = event.getSource() as Control;
    const ctx = button.getBindingContext() as Context | undefined;
    const aem = button.getModel("aem") as JSONModel;
    const t = textsOf(button);
    if (!ctx) return;
    const file = await Files.pickJsonFile();
    if (!file) return;
    try {
      const limits = (ctx.getModel() as ODataModel).bindContext("/runLimits()");
      const { maxPayloadBytes } = (await limits.requestObject().finally(() => limits.destroy())) as { maxPayloadBytes: number };
      const bytes = new Blob([file.text]).size;
      if (bytes > maxPayloadBytes) {
        MessageBox.error(t("payload.uploadTooLarge", [file.name, megabytes(bytes), megabytes(maxPayloadBytes)]));
        return;
      }
      await ctx.setProperty("payload", file.text);
      aem.setProperty("/typedPayload", file.text);
      MessageToast.show(t("payload.uploaded", [file.name, megabytes(bytes)]));
    } catch (e) {
      MessageBox.error(Actions.errorText(e));
    }
  },

  /** Formats the payload in the binding context of the page (the editor follows the binding). */
  onFormat(event: Event): void {
    const button = event.getSource() as Control;
    const ctx = button.getBindingContext() as Context | undefined;
    const aem = button.getModel("aem") as JSONModel;
    const contentType = ctx?.getProperty("contentType") as string | null | undefined;
    if (contentType && !/json/i.test(contentType)) {
      MessageToast.show(textsOf(button)("payload.cannotFormat", [contentType + " is not JSON"]));
      return;
    }
    try {
      const formatted = JsonTemplate.format(current(ctx?.getProperty("payload") as string | undefined, aem.getProperty("/typedPayload") as string | null) || "");
      if (ctx) {
        void ctx.setProperty("payload", formatted);
      }
      aem.setProperty("/typedPayload", formatted);
    } catch (e) {
      MessageToast.show(textsOf(button)("payload.cannotFormat", [(e as Error).message]));
    }
  }
};
