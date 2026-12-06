using {aem.suite as db} from '../db/schema';

/** Audit Log app: who changed or did what (role Operator). Read only - the entries are written by srv/lib/core/audit.ts. */
@path    : '/odata/v4/audit'
@requires: 'Operator'
service AuditService {

  /** Who changed or did what (Audit Log app) - written by srv/lib/core/audit.ts, never changed. */
  @readonly
  entity AuditLog as
    projection on db.AuditLog {
      *,
      // colour of the action: deleted red, created green, changed neutral, runs, imports, cleanups ... blue
      case action
        when 'DELETE' then 1
        when 'CREATE' then 3
        when 'UPDATE' then 0
        else 5
      end as actionCriticality : Integer,
      // the changed object in its app (not for deletes: it is gone); objects without an app of their own have none
      case
        when action = 'DELETE' or targetId is null then null
        when target = 'TestCases'        then '#AEMSuiteTestCases-manage&/TestCases(ID=' || targetId || ',IsActiveEntity=true)'
        when target = 'Brokers'          then '#AEMSuiteBrokers-manage&/Brokers(ID=' || targetId || ',IsActiveEntity=true)'
        when target = 'GlobalVariables'  then '#AEMSuiteVariables-manage&/GlobalVariables(ID=' || targetId || ',IsActiveEntity=true)'
        when target = 'NumberRanges'     then '#AEMSuiteNumberRanges-manage&/NumberRanges(ID=' || targetId || ',IsActiveEntity=true)'
        when target = 'ReceivedMessages' then '#AEMSuiteSavedMessages-display&/ReceivedMessages(' || targetId || ')'
        when target = 'TestRuns'         then '#AEMSuiteTestRuns-display&/TestRuns(' || targetId || ')'
        else null
      end as objectLink : String,
      // the run an action started or stopped
      case when runId is not null then '#AEMSuiteTestRuns-display&/TestRuns(' || runId || ')' else null end as runLink : String,
      case when runId is not null then 'Open run' else null end as runText : String(20),
      case when runId is null then true else false end as noRun : Boolean,
      // title of the object page: "Deleted · Test case"
      case when target is null then actionText else actionText || ' · ' || targetText end as title : String(130),
      // the changed fields or the parameters of details, one per line (srv/audit-service.ts)
      virtual null as changes : String
    };

  /** Names of the users (AuditLog.userInfo: the text of user). */
  @readonly
  entity Users as projection on db.Users;

  // ---- value helps of the Audit Log filters: the values in the log ----

  /** The users in the audit log. */
  @readonly
  @cds.redirection.target: false
  entity AuditUsers as
    select from db.AuditLog distinct {
      key user          as ID   : String(255) @title: '{i18n>User}',
          userInfo.name as name : String(511) @title: '{i18n>Name}'
    }
    where
      user is not null;

  /** The actions in the audit log, as codes and words. */
  @readonly
  @cds.redirection.target: false
  entity AuditActions as
    select from db.AuditLog distinct {
      key action,
          actionText
    }
    where
      action is not null;

  /** The kinds of objects in the audit log, as codes and words. */
  @readonly
  @cds.redirection.target: false
  entity AuditObjects as
    select from db.AuditLog distinct {
      key target,
          targetText
    }
    where
      target is not null;

  annotate AuditActions with {
    action @Common.Text: actionText  @Common.TextArrangement: #TextOnly;
  };

  annotate AuditObjects with {
    target @Common.Text: targetText  @Common.TextArrangement: #TextOnly;
  };

  /** How many days the audit log keeps its entries (a note in the Audit Log app). */
  function auditRetentionDays() returns Integer;
}
