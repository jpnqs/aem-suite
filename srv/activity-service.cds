/**
 * Server Activity app (role Operator): what runs on the server right now - every user's live subscriptions and
 * test runs, with their figures, the limits and the health of the server - and Stop for any of them.
 * Everything comes from the memory of this instance (the app runs on one instance, mta.yaml).
 */
@path    : '/odata/v4/activity'
@requires: 'Operator'
service ActivityService {

  type SubscriptionActivity {
    /** null while connecting */
    subscriptionId    : UUID;
    owner             : String(255);
    ownerName         : String(511);
    brokerId          : UUID;
    brokerName        : String(100);
    /** TOPIC, QUEUE_BROWSE, QUEUE_CONSUME */
    sourceType        : String(20);
    /** the topic subscriptions or the queue */
    source            : String;
    /** CONNECTING, ACTIVE, THROTTLED */
    state             : String(20);
    startedAt         : Timestamp;
    messageCount      : Integer;
    bytes             : Integer64;
    /** skipped because of the rate limits */
    dropped           : Integer;
    /** last 10 s */
    messagesPerSecond : Decimal(9, 1);
    lastMessageAt     : Timestamp;
    lastHeartbeatAt   : Timestamp;
    /** the idle timeout closes it then, unless its page sends a heartbeat before */
    idleClosesAt      : Timestamp;
    /** the last status, e.g. "More than 100 msg/s - not all messages are shown" */
    statusMessage     : String;
    statusAt          : Timestamp;
  }

  type RunActivity {
    runId             : UUID;
    summary           : String(500);
    startedBy         : String(255);
    startedByName     : String(511);
    startedAt         : Timestamp;
    total             : Integer;
    done              : Integer;
    passed            : Integer;
    failed            : Integer;
    skipped           : Integer;
    /** messages sent per second, last 10 s */
    messagesPerSecond : Decimal(9, 1);
    /** the brokers of the run, comma separated */
    brokers           : String;
  }

  type Activity {
    at                           : Timestamp;
    // ---- server
    startedAt                    : Timestamp;
    uptimeSeconds                : Integer;
    heapUsedBytes                : Integer64;
    heapTotalBytes               : Integer64;
    rssBytes                     : Integer64;
    /** open WebSocket connections (Live Subscriber, Run dialog); null when unknown */
    webSocketConnections         : Integer;
    // ---- limits (cds.aemSuite) and their use
    maxSubscriptionsPerUser      : Integer;
    maxMessagesPerSecond         : Integer;
    maxBytesPerSecond            : Integer64;
    idleTimeoutSeconds           : Integer;
    consumeIdleTimeoutSeconds    : Integer;
    heldPayloadBytes             : Integer64;
    maxHeldPayloadBytes          : Integer64;
    maxActiveRuns                : Integer;
    maxActiveRunsPerUser         : Integer;
    // ---- totals
    subscriptionMessagesPerSecond : Decimal(9, 1);
    runMessagesPerSecond         : Decimal(9, 1);
    subscriptions                : many SubscriptionActivity;
    runs                         : many RunActivity;
  }

  /** Everything the page shows, in one call (it polls every few seconds). */
  function overview() returns Activity;

  /** Stops anyone's live subscription; its page shows "Stopped by operator <user>". False when it had ended already. */
  action stopSubscription(subscriptionId : UUID not null) returns Boolean;

  /** Stops anyone's run: what was not sent yet is skipped, with "stopped by operator <user>" as the reason. */
  action stopRun(runId : UUID not null) returns Boolean;

  /** Stops every live subscription; returns how many. */
  action stopAllSubscriptions() returns Integer;

  /** Stops every running run; returns how many. */
  action stopAllRuns() returns Integer;
}
