/**
 * Websocket channel (ws[s]://<host>/ws/live) for server push.
 * Clients enter a context (subscriptionId or runId) via
 *   {"event":"wsContext","data":{"context":"<id>"}}
 * and only receive events of that context - the wsContext action below checks that the run or subscription is
 * theirs (an Operator may enter any).
 */
@protocol: 'ws'
@path    : 'live'
@requires: 'Tester'
service LiveService {

  /** Called by the websocket plugin after it entered the context(s); rejects (and exits them) when they are not the user's. */
  action wsContext(context : String, contexts : array of String, exit : Boolean, reset : Boolean);

  /** A message received by a live subscription. */
  event message {
    @ws.context
    subscriptionId : UUID;
    brokerId       : UUID;
    topic          : String;
    /** the payload - a preview (its first cds.aemSuite.subscriptions.maxPayloadBytes) when truncated */
    payload        : LargeString;
    /** only a preview was sent: the server holds the full payload for "Save" (SubscribeService.ReceivedMessages, subscriptionId + seq) */
    truncated      : Boolean;
    /** bytes of the full payload */
    size           : Integer;
    contentType    : String;
    userProperties : LargeString;
    correlationId  : String;
    deliveryMode   : String;
    receivedAt     : Timestamp;
    seq            : Integer;
  }

  /** Subscription state changes: STOPPED (by the user, idle timeout, shutdown), STOPPED_BY_OPERATOR (Server Activity app), DOWN (dropped by the broker), THROTTLED / RESUMED (message rate). */
  event subscriptionStatus {
    @ws.context
    subscriptionId : UUID;
    status         : String;
    message        : String;
  }

  /** Progress of a test run. */
  event runProgress {
    @ws.context
    runId    : UUID;
    status   : String;
    total    : Integer;
    done     : Integer;
    passed   : Integer;
    failed   : Integer;
    skipped  : Integer;
    resultId : UUID;
  }
}
