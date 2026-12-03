sap.ui.define(["module", "sap/ui/core/mvc/ControllerExtension", "sap/m/MessageStrip"], function (module, ControllerExtension, MessageStrip) {
  "use strict";

  /**
   * A note above the filters: how long the audit log keeps its entries (config audit.retentionDays, from the backend),
   * so nobody wonders where older entries went.
   */
  return ControllerExtension.extend(module.id.replace(/\.controller$/, "").replace(/\//g, "."), {
    override: {
      // after rendering: the page header with the filter bar exists then
      onAfterRendering: function () {
        if (this._note) {
          return;
        }
        var view = this.base.getView();
        var header = view.findAggregatedObjects(true, function (c) {
          return c.isA("sap.f.DynamicPageHeader");
        })[0];
        if (!header) {
          return;
        }
        this._note = new MessageStrip({ type: "Information", showIcon: true, visible: false }).addStyleClass("sapUiTinyMarginBottom");
        header.insertContent(this._note, 0);
        var note = this._note;
        var i18n = view.getController().getAppComponent().getModel("i18n").getResourceBundle();
        view
          .getModel()
          .bindContext("/auditRetentionDays()")
          .requestObject()
          .then(function (result) {
            var days = result && result.value;
            if (days) {
              note.setText(i18n.getText("retentionNote", [days]));
              note.setVisible(true);
            }
          })
          .catch(function (e) {
            // eslint-disable-next-line no-console
            console.warn("[aem-suite] could not read the audit log retention", e);
          });
      }
    }
  });
});
