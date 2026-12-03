sap.ui.define(["sap/fe/core/AppComponent", "com/aem/suite/auditlog/shared/Navigation"], function (AppComponent, Navigation) {
  "use strict";
  return AppComponent.extend("com.aem.suite.auditlog.Component", {
    metadata: { manifest: "json" },

    init: function () {
      AppComponent.prototype.init.apply(this, arguments);
      // the object and run links of the entries go through the launchpad (shared/Navigation.js)
      Navigation.handleAppLinks();
    }
  });
});
