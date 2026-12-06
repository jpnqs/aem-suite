using AuditService as service from '../../srv/audit-service';

// field titles: db/schema.cds - here only the layout of the Audit Log app

annotate service.AuditLog with @(
  // object page: "Deleted · Test case", below it who and when
  UI.HeaderInfo         : {
    TypeName      : '{i18n>AuditEntry}',
    TypeNamePlural: '{i18n>AuditLog}',
    Title         : {Value: title},
    Description   : {Value: (user || ' · ' || at)}
  },
  // "At" is a date range (last 7 days, yesterday, ...): FE offers those for a single range only; it starts at the
  // last 7 days, today included (manifest: filterFields.at.settings.defaultValues)
  Capabilities.FilterRestrictions: {FilterExpressionRestrictions: [{
    Property          : at,
    AllowedExpressions: 'SingleRange'
  }]},
  UI.SelectionFields    : [
    at,
    user,
    action,
    target
  ],
  // newest first
  UI.PresentationVariant: {
    SortOrder     : [{
      Property  : at,
      Descending: true
    }],
    Visualizations: ['@UI.LineItem']
  },
  UI.LineItem           : [
    {Value: at},
    {Value: user},
    {
      Value      : action,
      Criticality: actionCriticality
    },
    // the object in its app (shared/Navigation.js follows the link through the launchpad)
    {
      $Type: 'UI.DataFieldWithUrl',
      Value: target,
      Url  : objectLink
    },
    {Value: name},
    {
      $Type: 'UI.DataFieldWithUrl',
      Value: runText,
      Url  : runLink,
      Label: '{i18n>Run}'
    },
    {Value: details}
  ],
  // ---- object page: what happened (header), what changed, the history of the object, the technical rest ----
  UI.FieldGroup #Header : {Data: [
    {
      Value      : action,
      Criticality: actionCriticality
    },
    {
      $Type: 'UI.DataFieldWithUrl',
      Value: target,
      Url  : objectLink
    },
    {Value: name},
    // only for entries of a run
    {
      $Type            : 'UI.DataFieldWithUrl',
      Value            : runText,
      Url              : runLink,
      Label            : '{i18n>Run}',
      ![@UI.Hidden]    : noRun
    }
  ]},
  UI.HeaderFacets       : [{
    $Type : 'UI.ReferenceFacet',
    ID    : 'Header',
    Target: '@UI.FieldGroup#Header'
  }],
  UI.FieldGroup #Changes: {Data: [{Value: changes}]},
  UI.FieldGroup #Technical: {Data: [
    {Value: targetId},
    {Value: ID},
    {Value: service}
  ]},
  // the entries of the same object, newest first (this one too)
  UI.LineItem #History  : [
    {Value: at},
    {Value: user},
    {
      Value      : action,
      Criticality: actionCriticality
    },
    {Value: name},
    {Value: details}
  ],
  UI.PresentationVariant #History: {
    SortOrder     : [{
      Property  : at,
      Descending: true
    }],
    Visualizations: ['@UI.LineItem#History']
  },
  UI.Facets             : [
    {
      $Type : 'UI.ReferenceFacet',
      ID    : 'Changes',
      Target: '@UI.FieldGroup#Changes',
      Label : '{i18n>Changes}'
    },
    {
      $Type : 'UI.ReferenceFacet',
      ID    : 'History',
      Target: 'history/@UI.PresentationVariant#History',
      Label : '{i18n>ObjectHistory}'
    },
    // last and behind "Show More": nobody needs it first
    {
      $Type             : 'UI.ReferenceFacet',
      ID                : 'Technical',
      Target            : '@UI.FieldGroup#Technical',
      Label             : '{i18n>Technical}',
      ![@UI.PartOfPreview]: false
    }
  ]
) {
  details           @UI.MultiLineText;
  // "Created", "Test case": the words only, the dropdowns filter by the code behind them
  action            @Common.Text: actionText  @Common.TextArrangement: #TextOnly
                    @Common.ValueListWithFixedValues
                    @Common.ValueList: {
                      CollectionPath: 'AuditActions',
                      Parameters    : [
                        {
                          $Type            : 'Common.ValueListParameterInOut',
                          LocalDataProperty: action,
                          ValueListProperty: 'action'
                        },
                        {
                          $Type            : 'Common.ValueListParameterDisplayOnly',
                          ValueListProperty: 'actionText'
                        }
                      ]
                    };
  target            @Common.Text: targetText  @Common.TextArrangement: #TextOnly
                    @Common.ValueListWithFixedValues
                    @Common.ValueList: {
                      CollectionPath: 'AuditObjects',
                      Parameters    : [
                        {
                          $Type            : 'Common.ValueListParameterInOut',
                          LocalDataProperty: target,
                          ValueListProperty: 'target'
                        },
                        {
                          $Type            : 'Common.ValueListParameterDisplayOnly',
                          ValueListProperty: 'targetText'
                        }
                      ]
                    };
  // name of the user; the user id alone if that user has not logged in since names are kept
  user              @Common.Text: userInfo.name  @Common.TextArrangement: #TextFirst
                    @Common.ValueList: {
                      CollectionPath: 'AuditUsers',
                      Parameters    : [
                        {
                          $Type            : 'Common.ValueListParameterInOut',
                          LocalDataProperty: user,
                          ValueListProperty: 'ID'
                        },
                        {
                          $Type            : 'Common.ValueListParameterDisplayOnly',
                          ValueListProperty: 'name'
                        }
                      ]
                    };
  actionText        @UI.Hidden;
  targetText        @UI.Hidden;
  actionCriticality @UI.Hidden;
  objectLink        @UI.Hidden;
  runLink           @UI.Hidden;
  // not hidden: it is the text of the "Run" link column (FE leaves out columns of hidden properties)
  runText           @UI.HiddenFilter  @title: '{i18n>Run}';
  runId             @UI.Hidden;
  // not hidden: FE leaves out a hidden title
  title             @UI.HiddenFilter;
  noRun             @UI.Hidden;
  // what was changed or done, one per line (srv/admin-service.ts)
  changes           @UI.MultiLineText  @UI.HiddenFilter  @title: '{i18n>Details}';
  ID                @title: '{i18n>EntryID}';
};

