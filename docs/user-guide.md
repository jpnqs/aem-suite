# AEM Test Suite – User Guide

The AEM Test Suite tests **SAP Advanced Event Mesh** brokers without code: save messages as **test cases**, send them to one or several brokers with one click, see at once whether each broker accepted them, and **watch topics and queues live**.

Every chapter starts with the clicks, step by step (the element to click is framed in orange in the pictures), followed by what is good to know.

---

## Contents

- [1. Getting started](#1-getting-started)
- [2. Set up brokers (Configurator)](#2-set-up-brokers-configurator)
  - [Brokers from a BTP destination](#brokers-from-a-btp-destination)
  - [Export and import the configuration](#export-and-import-the-configuration)
- [3. Global variables (Configurator)](#3-global-variables-configurator)
- [4. Organize test cases in folders](#4-organize-test-cases-in-folders)
  - [Export and import](#export-and-import)
- [5. Create and edit a test case](#5-create-and-edit-a-test-case)
  - [The fields](#the-fields)
  - [Versions](#versions)
  - [Tags and editing many test cases at once](#tags-and-editing-many-test-cases-at-once)
- [6. Run tests](#6-run-tests)
  - [Default broker and run settings](#default-broker-and-run-settings)
  - [Advanced settings](#advanced-settings)
  - [What do the results mean?](#what-do-the-results-mean)
- [7. Check results](#7-check-results)
- [8. Watch messages live (Live Subscriber)](#8-watch-messages-live-live-subscriber)
- [9. Saved messages](#9-saved-messages)
- [10. Variables and templates](#10-variables-and-templates)
  - [Number ranges (Configurator)](#number-ranges-configurator)
  - [Test data with faker](#test-data-with-faker)
- [11. Use an AI assistant (MCP)](#11-use-an-ai-assistant-mcp)
- [12. Clean up old data (Operator)](#12-clean-up-old-data-operator)
- [13. Audit log (Operator)](#13-audit-log-operator)
- [14. Server activity (Operator)](#14-server-activity-operator)
- [15. Tips and troubleshooting](#15-tips-and-troubleshooting)

---

## 1. Getting started

**Get access**

1. Ask your BTP administrator for a role collection:

   | Role collection | What you can do |
   |---|---|
   | **AEM_Suite_Tester** | create and run tests, watch topics and queues, save messages |
   | **AEM_Suite_Configurator** | as Tester, plus set up brokers, global variables and number ranges |
   | **AEM_Suite_Operator** | as Tester, plus clean up old data, read the audit log, stop anyone's run, delete anyone's saved message and consume from the queues of production brokers |
   | **AEM_Suite_Admin** | everything |

   Administrators assign it in the BTP cockpit: *subaccount → Security → Role Collections →* the role collection *→ Edit → Users →* add the user *→ Save*.
2. Open the launchpad link of the suite and sign in. Just received a role? **Sign out and in again** – roles are part of the login.
3. The **Home** page opens. Click a tile to open an app.

**The apps**

| App | What for | Role |
|---|---|---|
| **Home** | the state of the suite at a glance, your apps, the latest runs | everyone |
| **Test Cases** | create, organize and run test cases | Tester |
| **Test Runs** | results of all runs | Tester |
| **Live Subscriber** | watch topics and queues live | Tester |
| **Saved Messages** | messages kept from the Live Subscriber | Tester |
| **Brokers** | connections to the brokers | Configurator |
| **Global Variables** | values for all test cases | Configurator |
| **Number Ranges** | document numbers (like SAP) for your messages | Configurator |
| **Data Cleanup** | delete old runs, messages and setups | Operator |
| **Audit Log** | who changed or did what (read only) | Operator |
| **Server Activity** | live subscriptions and runs of all users, stop any of them | Operator |
| **Help** | this guide, with a search | everyone |

On **Home** the tiles are grouped into **Testing**, **Configuration** (brokers, global variables, number ranges) and **Operations** (data cleanup, audit log). **Needs attention** lists what is wrong (failed results, a broker whose connection test failed); **OK** hides a notice until the situation changes, **Show again** brings it back.

Every page has a **Help** button at the top right: it opens the matching part of this guide in a new tab, so you keep your work.

**The usual way**

1. A configurator adds the brokers once ([chapter 2](#2-set-up-brokers-configurator)).
2. You create test cases, optionally in folders ([chapters 4–5](#4-organize-test-cases-in-folders)).
3. You select test cases or a folder → **Run…** → choose brokers → **Run** ([chapter 6](#6-run-tests)).
4. Problems show in the run dialog, all details in **Test Runs** ([chapter 7](#7-check-results)).
5. To see what really arrives on a topic, use the **Live Subscriber** ([chapter 8](#8-watch-messages-live-live-subscriber)).

**Terms**

| Term | Meaning |
|---|---|
| **Broker** | an AEM event broker service (more exactly: one message VPN on it) |
| **Message VPN** | a separate area on a broker, with its own users, topics and queues |
| **Topic** | the address a message is published to, e.g. `shop/orders/eu/created/v1`. Subscriptions may use wildcards: `*` one level, `>` everything below |
| **Queue** | keeps messages until a consumer takes them; fed by topic subscriptions |
| **Persistent / Direct** | delivery mode: *persistent* (guaranteed) messages are acknowledged by the broker, *direct* ones are fire and forget |
| **ACK** | the broker's confirmation that it took a persistent message; *ACK latency* is how long that took |
| **TTL**, **DMQ** | time to live of a message; the dead message queue that expired messages go to |
| **Variable** | a value written `{{name}}` in topics and payloads, filled in when the message is sent |

---

## 2. Set up brokers (Configurator)

A broker is either entered here (**direct**: the password is typed whenever it is needed, never saved) or taken from a **BTP destination** (nobody types a password; see [below](#brokers-from-a-btp-destination)).

**Step by step (direct)**

1. Open **Brokers** and click **Create**.

   ![The Brokers list with the Create button](images/guides/broker-1-list.png)

2. Enter **Name**, **URL**, **Message VPN** and – if all users share one – **Username**. Leave **Credentials** on **DIRECT** and **Active** ticked.

   ![The filled form of a direct broker](images/guides/broker-2-form.png)

3. Click **Create** at the bottom. The broker page opens.

   ![The saved broker with the Test Connection button](images/guides/broker-3-saved.png)

4. Click **Test Connection**, enter the password, click **Test**. The header shows the result (*Last Connection Test*).

   ![The password dialog of the connection test](images/guides/broker-4-test-connection.png)

**The fields**

| Field | What to enter |
|---|---|
| **Name** | how the broker is shown everywhere, e.g. `dev`, `qa-eu` |
| **Credentials** | **DIRECT** (Direct Input) or **DESTINATION** (BTP Destination) |
| **URL** | the host is enough, e.g. `mr-xyz.messaging.solace.cloud` – it becomes `wss://…:443`; with port `55443` `tcps://`, with `55555` `tcp://` |
| **Message VPN** | e.g. `dev-vpn` |
| **Username** | optional (often `solace-cloud-client`). Empty: every user enters a username together with the password |
| **Active** | inactive brokers are not offered for runs and subscriptions |
| **Production** | a production system: every run asks *Send to Production?* first, AI assistants cannot use it, and only admins consume messages from its queues (browsing works for everyone) |
| **Available for AI Agents** | destination brokers only: may an AI assistant use it? (never for production brokers) |
| **Client Name Prefix**, **Connect Timeout (ms)** | under *Advanced*; rarely needed |

Where is the connection data? In the AEM console: *Cluster Manager → your service → Connect → Solace Web Messaging*.

**Good to know**

- **Passwords are never saved.** They are used for the one run, connection test or subscription they were entered for.
- **Test Connection** also works for several brokers at once: select them in the list. Destination brokers are tested right away, and also automatically when they are saved.
- **Broker variables** (tab *Broker Variables*) are values that apply only to this broker, e.g. `region = eu` – see [chapter 10](#10-variables-and-templates).

### Brokers from a BTP destination

The technical user of the broker and its password are kept in BTP; runs, tests, subscriptions and the AI assistant log in as that user.

1. In the **BTP cockpit**: *subaccount → Connectivity → Destinations → Create Destination*.
2. Fill in:

   | Field | Value | Example |
   |---|---|---|
   | **Name** | any name | `aem-dev` |
   | **Type** / **Proxy Type** | `HTTP` / `Internet` | |
   | **URL** | the web messaging endpoint (the cockpit wants `https://`, the suite connects with `wss://`) | `https://mr-xyz.messaging.solace.cloud:443` |
   | **Authentication** | `BasicAuthentication` | |
   | **User**, **Password** | the technical user of the broker | `solace-cloud-client` |
   | **New Property** `msgVpn` | the message VPN – required | `dev-vpn` |
   | **New Property** `smfUrl` | optional: connect with this URL instead, e.g. SMF over TLS | `tcps://mr-xyz.messaging.solace.cloud:55443` |

   Or save this as a file and use **Import Destination** (then enter the password):

   ```properties
   Name=aem-dev
   Type=HTTP
   URL=https\://mr-xyz.messaging.solace.cloud\:443
   ProxyType=Internet
   Authentication=BasicAuthentication
   User=solace-cloud-client
   Password=<password of the technical user>
   msgVpn=dev-vpn
   ```

3. In the suite: **Brokers → Create**, **Credentials** = **DESTINATION**, pick the destination (the list shows URL and VPN), **Create**. The connection is tested at once.

> **The technical user decides what the tests may do.** Give it an ACL profile that allows the topics you test – and nothing more on production brokers.

### Export and import the configuration

Brokers, global variables and number ranges can be saved as a JSON file – to set up a second system the same way, as a backup or to keep them in Git. Each of the three apps has **Export** and **Import** above its list.

- **Export**: select rows → **Export** (nothing selected = all). No passwords, no IDs, no connection status; number ranges without their counter.
- **Import**: **Import** → choose a file exported from the same app. It is checked and you confirm what will be added.
- **Import only adds.** Existing entries are never changed. A name that is taken gets a number (`ORDERS_2`, `aem-dev (2)`); the confirmation lists these.
- **All or nothing.** If anything in the file is wrong, nothing is imported and the message lists every problem.

---

## 3. Global variables (Configurator)

A global variable is a value every test case can use, written `{{name}}`, e.g. `{{app}}`.

1. Open **Global Variables** and click **Create**.

   ![The Global Variables list](images/guides/variables-1-list.png)

2. Enter **Name** and **Value**, click **Create** at the bottom.

   ![A new global variable](images/guides/variables-2-form.png)

Names may contain letters, digits, `_ . -` and must be unique. Values that differ per broker belong to the broker (*Broker Variables*), values for a group of tests to a folder. **Export** / **Import** copy them to another system ([see above](#export-and-import-the-configuration)).

---

## 4. Organize test cases in folders

The **Test Cases** list is a tree: folders contain test cases and other folders. The list opens with **My Test Cases**; switch to **All Test Cases** above the table to see those of your colleagues too.

| To … | do this |
|---|---|
| create a folder | **Create ▾ → Folder**, enter *Folder name*, **Create** at the bottom. Select a folder first to create it inside. |
| create a test case | **Create ▾ → Test Case** (inside the selected folder) – see [chapter 5](#5-create-and-edit-a-test-case) |
| move | **drag & drop** onto a folder, or **Cut** and **Paste** |
| change the order | drag & drop between rows, or **Move Up / Move Down** (folders always come first) |
| copy | select rows → **Copy**. A folder is copied **with everything in it** as "… (Copy)". |
| delete | select rows → **Delete**. A folder is deleted **with everything in it**. |

![The Create menu of the test case list](images/guides/testcase-1-create-menu.png)

**Folder variables** (on the folder page) apply to all test cases inside the folder and its subfolders – handy for values a group shares, e.g. `domain = orders`.

The columns **Last Result** and **Last Run At** show the outcome of the latest run of each test case.

### Export and import

To copy test cases to another system, share them or keep them in Git:

1. Select folders or test cases (nothing selected = everything) and click **Export**. A JSON file is downloaded.

   ![Export and Import in the toolbar of the test case list](images/guides/export-1-toolbar.png)

2. In the other system select the target folder (or nothing for the top level), click **Import** and choose the file. It is checked and you confirm.

- The file holds everything that defines a test – topic, payload, settings, documentation, user properties, variables (also of folders) – but no results, authors or broker data.
- **Import only adds**: importing a file twice gives two copies. **All or nothing**: if anything is wrong, nothing is imported and every problem is listed with its place, e.g. `Orders / Order created: payload: Payload is not valid JSON`.

---

## 5. Create and edit a test case

### Create a test case

1. In **Test Cases** select the folder and click **Create ▾ → Test Case**.
2. Enter the **Topic**, e.g. `shop/orders/{{region}}/created/v1/{{uuid}}`. The **Name** follows the topic until you type your own.

   ![The topic of a test case](images/guides/testcase-2-topic.png)

3. Change the **Payload**. Type `{{` and a list opens with everything you can use – variables (with where each value comes from), built-ins, number ranges, faker data. Keep typing to narrow it, **Enter** takes an entry.

   ![Suggestions while typing {{ in the payload](images/guides/testcase-3-suggestions.png)

4. Click **Preview**, choose a broker, **Resolve**: you see the message exactly as it would be sent. Nothing is sent.

   ![The preview of a test case](images/guides/testcase-4-preview.png)

5. Click **Create** at the bottom to save.

### Change a test case

Open it, click **Edit**, change, click **Save** at the bottom. **Discard Draft** throws your changes away. An unsaved draft is kept while you are away; others see that you are editing.

### The fields

The page of a test case has the sections **Message** (topic, name), **Payload**, **Variables**, **Run** (default broker and run settings), **Documentation** (tags and documentation) and **Advanced** (optional message settings, user properties and the versions). A folder has **Message** (its name), **Contents**, **Variables**, **Run**, **Documentation** and **Versions**.

| Field | Default | Meaning |
|---|---|---|
| **Topic** | – (required) | where to publish. Variables yes, wildcards (`*`, `>`) no. One line: **Enter** adds nothing, **Tab** moves on. |
| **Name** | the topic | your own name stays once you typed it |
| **Payload** | a small sample | JSON editor: **Valid / Invalid JSON** status, **Upload** (a JSON file replaces the payload, e.g. one from **Download JSON** in the Live Subscriber), **Format**, **(?)** lists all expressions. Up to 10 MB. Placeholders may also stand outside strings: `"qty": {{qty}}` |
| **Documentation** | – | section **Documentation**, below the tags (test cases and folders): what the test is for, with headings, lists, links and tables. Kept as Markdown – **Export as Markdown** saves it as a `.md` file named after the test case |
| **Delivery Mode** | Persistent | section **Advanced**, like the next four rows. **Persistent (Guaranteed)**: passes when the broker acknowledges. **Direct**: passes when sent. |
| **Correlation ID** | `{{uuid}}` | set on the message |
| **Content Type** | `application/json` | empty = detected from the payload |
| **ACK Timeout (ms)** | 5000 | how long to wait for the acknowledgement |
| **Time to Live (ms)**, **Priority**, **DMQ Eligible** | empty | empty = no expiry / broker default |
| **Default Broker** | – | section **Run** (test cases and folders): the broker **Run** starts on without asking – see [Default broker and run settings](#default-broker-and-run-settings) |
| **Repetitions**, **Delay Between Messages (ms)**, **Stop on First Failure** | – | section **Run** (test cases and folders): what the [advanced settings](#advanced-settings) of **Run** start with – see [Default broker and run settings](#default-broker-and-run-settings) |
| **User Properties** | – | section **Advanced**: name, type and value of SMF user properties; values may use variables; an empty type is detected (`42` Integer, `true` Boolean, else String) |
| **Variables** | – | values for this test case only – they win over all others |
| **Tags** | – | section **Documentation**, at the top: words to find and run test cases by, e.g. `smoke`, `regression` (test cases and folders). Type a word and press Enter, a comma or a blank: it becomes a colored pill; × removes it. Tags already in use are suggested while typing, and the value help icon lists them all (with how many test cases use each) to tick. Stored in lower case; one word each (letters, digits, `.` `_` `-`) |

Save before running – a draft cannot be run.

### Versions

Every save keeps a **version** (section *Advanced* → *Versions* at the bottom of the page): who saved it when, and which fields changed. Select one and click **Restore** to put the test case back to that state – the restore is a version of its own, so you can go back again. The last 50 versions are kept. A test case that someone is editing cannot be restored until the draft is saved or discarded.

### Tags and editing many test cases at once

- To run all test cases with a tag: pick it in the **Tags** filter of the list (suggested while typing, or from its value help; several tags: test cases with any of them), **Go**, select all, **Run…**.
- **Edit Selected…** changes all selected test cases in one go: add or remove tags, set the delivery mode or the ACK timeout, or replace a part of the topics (e.g. `/v1/` → `/v2/`). A selected folder stands for every test case below it (tags are set on the folder itself). Empty fields stay as they are. If one result would break a rule, nothing is changed; test cases that someone is editing are left alone and named.

---

## 6. Run tests

**Step by step**

1. In **Test Cases** tick test cases or folders (a folder runs everything inside it, in tree order) and click **Run…** – or **Run…** on a test case page.

   ![Rows selected, the Run button](images/guides/run-1-select.png)

2. Tick the **brokers** (the default broker of the test cases, else those of your last run, are preselected; type in the search field to find one). If the test cases have a usable [default broker](#default-broker-and-run-settings), this step is skipped: the run starts at once. The icon shows how a broker logs in: **cloud** = BTP destination, nothing to enter; **key** = direct, enter the **password** (and username if asked) – for this run only.
3. Optional: open **Advanced settings** (see below). Click **Run**.

   ![The run dialog with the advanced settings open](images/guides/run-2-dialog.png)

4. Progress shows live. When it is **Finished** (green if all passed), the problems are listed. **Open Results** shows the run in *Test Runs*.

   ![A finished run (here without a reachable broker, so every message ended with an error)](images/guides/run-3-finished.png)

You can close the dialog at any time – the run goes on. **Stop run** ends it early. The run's page in **Test Runs** follows a run in progress by itself (it reads the results again every few seconds) and has **Stop Run** in its header as long as the run is running, so you can stop it from there too.

### Default broker and run settings

If you always run a test case (or a whole folder) on the same broker, give it a **Default Broker**: open it, **Edit**, choose the broker in the section **Run**, **Save**. A test case without its own default broker uses the one of the nearest folder above it, so one setting on a folder covers everything below.

![The section Run with the default broker and the repetitions of a test case](images/guides/run-4-default-broker.png)

When you click **Run…**:

- **The run starts at once, without the broker list,** if all selected test cases (a folder stands for those inside it) have the same default broker and that broker is active, is a **BTP destination** (nothing to enter) and is **not a production broker**. The dialog opens directly with the progress and says which broker it used. The run uses the run settings of the test cases (see below), else it is sent once, without the repetitions, pause and order of your last run.
- **The broker list opens as before,** with the default broker already ticked, if that broker needs a password (direct) or is a production broker – a password or a confirmation is always asked for.
- **The broker list opens as before** if the selected test cases have different default brokers or none, or the broker is no longer active.

To choose other brokers for a single run, clear **Default Broker** on the test case or its folder (or select test cases with different ones).

The section **Run** also takes the **Repetitions**, the **Delay Between Messages (ms)** and **Stop on First Failure** that **Run** starts with – for a test case that is always sent, say, 10 times with 500 ms in between. Like the default broker, an empty field means the value of the nearest folder above; if the selected test cases have different values (or none), the dialog starts with the settings of your last run. With such values the **Advanced settings** of the dialog open by themselves, so you see them and can still change them for this run. A run that starts at once on the default broker uses them too. *Stop on First Failure* counts once it was switched on or off on the test case itself; until then the folder's setting applies.

### Advanced settings

The settings of the **Run** section of the test cases are used, else the settings of your last run are remembered. When one of them is not the default, the panel opens by itself, so you see what the run will send; below it the dialog shows how many messages that makes (and the most a run may have). The limits come from the server.

| Setting | Meaning |
|---|---|
| **Repetitions** | how often **every** test case is sent to **every** broker (1 – 1000). Variables, `{{uuid}}`, number ranges and faker values are new for every message. |
| **Pause between messages** | 0 – 60 000 ms between two messages to the same broker. Brokers run in parallel. |
| **Order** | **Whole selection**: a, b, c, a, b, c … **Each test case**: a, a, a, b, b, b … |
| **Stop at the first failure** | after a failed message the rest of **that broker** is not sent (*SKIPPED*) |

The dialog tells you what you are about to start ("30 or more messages … the pauses alone take about 2 min") and remembers your settings. A run has at most 5000 messages.

### What do the results mean?

| Result | Meaning |
|---|---|
| **PASSED** | persistent: the broker acknowledged the message. Direct: it was sent. |
| **FAILED** | the broker rejected the message, or no acknowledgement came in time |
| **ERROR** | not sent at all – unknown variable, invalid JSON, wrong password, broker not reachable … |
| **SKIPPED** | not sent: the run was stopped, or *Stop at the first failure* |

A whole run ends **PASSED**, **FAILED** (a message failed, or the run was aborted - also when the server was restarted while it ran), **STOPPED** (stopped by you, nothing failed before) or is still **RUNNING**.

PASSED means the broker **accepted** the message – not that a consumer processed it. To see that, use the Live Subscriber.

---

## 7. Check results

**Test Runs** has one row per message: test case, broker, repetition, status, ACK latency, topic and error. Newest first; **your** runs by default (filter *Started By*). The filters *Test Case*, *Broker* and *Started By* offer the values of the existing results, *Status* is a dropdown.

![The Test Runs list](images/guides/results-2-list.png)

- Click a **test case** or **broker** name to open it, the **run** to see all its results with the totals.
- Click a row for the details: the **resolved payload** that was really sent (formatted, read-only; of a payload above 1 MB its first 1 MB), topic, correlation ID and the error text.

   ![The results of a run](images/guides/results-1-run.png)

- The **Last Result** of each test case is also shown in the test case list and on its page – with **Last Runs** (the outcomes of its last 20 runs, oldest first: `P` passed, `F` failed, `E` error).
- **Compare…** on a run's page compares it with an earlier run (preselected: the earlier run of the same test cases and brokers, else your own, else the one before it): per test case and broker it shows what **broke**, what was **fixed**, what is **new**, **no longer run** or **not run** (stopped, or not sent yet), and the ACK latency before and now.
- On a broker's page (**Brokers**, admins) **Runs per Day** shows how many messages it got per day, how many passed, and the average and highest ACK latency.

---

## 8. Watch messages live (Live Subscriber)

**Step by step**

1. Open **Live Subscriber** and choose the **Broker** (enter the password for a direct broker).
2. **Source**: **Topics** – type a topic, **Add**; add as many as you need. Or **Browse Queue** (shows messages, leaves them in the queue) or **Consume Queue** (takes them out of the queue).

   ![Topics entered in the Live Subscriber](images/guides/subscriber-1-topics.png)

3. Click **Start**. New messages appear on the left; click one for payload, properties and delivery mode on the right.
4. Keep the setup for next time: **Save as…**, a name, **Save**. Next time pick it under **Saved setup**. A setup holds broker, source, topics and username – **never a password**.

   ![Saving a setup](images/guides/subscriber-2-save-setup.png)

5. **Stop** when you are done.

| Button | Effect |
|---|---|
| **Pause** / **Clear** | stop updating the list / empty it |
| Filter field | filter by topic or payload text |
| **Copy Payload** | copy the payload of the selected message |
| **Download JSON** | save the full payload of a JSON message as a `.json` file - of a large message too |
| **Save** / **Save as Test Case** | keep the message in *Saved Messages* / and create a test case from it |
| **Active Subscriptions** | your running subscriptions; stop forgotten ones |

**Good to know**

- Wildcards: `*` = one level, `>` = everything below, e.g. `shop/orders/>`.
- Up to 5 subscriptions at a time. One ends by itself about 5 minutes after you close the page.
- The list keeps the latest 500 messages; above 100 messages per second not all are shown.
- Of a message above 512 KB you see its beginning only (the *Size* column shows the full size). **Save** and **Download JSON** still use the full message - soon after it arrived: the server holds large payloads for a limited time. **Copy Payload** copies the part shown. **Save as Test Case** works for payloads up to 10 MB (the limit of a test case).
- Messages from a topic subscription arrive as *Direct*, even if they were published persistent.
- **End-to-end check**: subscribe to your test topics, run your test cases in another tab and watch them arrive.

---

## 9. Saved messages

Messages you kept in the Live Subscriber (**Save** or **Save as Test Case**).

1. Open **Saved Messages** and click a message.

   ![The list of saved messages](images/guides/messages-1-list.png)

2. **Create Test Case** turns it into a test case (topic, payload, user properties) at the top level of **Test Cases** – drag it into a folder.

   ![A saved message with the Create Test Case button](images/guides/messages-2-page.png)

**Delete** removes saved messages you no longer need.

---

## 10. Variables and templates

Write `{{name}}` in **topic, payload, correlation ID and user property values**; it is replaced when the message is sent. Check with **Preview** before running.

### Where values come from (first match wins)

| Priority | Source | Typical use |
|---|---|---|
| 1 | test case variables | values for this one test |
| 2 | broker variables | per environment (`region`, `tenant`) |
| 3 | folder variables (inner folder first) | values a group of tests shares |
| 4 | global variables | values for everything (`app`) |
| 5 | built-ins | below |

Variables may contain other variables, e.g. `topicBase = {{app}}/{{region}}`.

### Built-ins

| Expression | Result |
|---|---|
| `{{uuid}}` | a UUID – the **same** in topic, payload and correlation ID of one message |
| `{{newUuid}}` | a new UUID every time it appears |
| `{{now}}`, `{{timestamp}}`, `{{date}}` | the time as `2026-10-14T20:15:00.000Z`, in milliseconds, the date `2026-10-14` |
| `{{randomInt(1,100)}}` | a random whole number from 1 to 100 |
| `{{broker.name}}`, `{{broker.msgVpn}}`, `{{broker.id}}` | the broker the message goes to |
| `{{numberRange.ORDERS}}` | the next number of the range *ORDERS* – [below](#number-ranges-configurator) |
| `{{faker.person.fullName}}` … | realistic test data – [below](#test-data-with-faker) |

### Example

Global `app = shop`, broker variable on *dev* `region = eu`, test case variable `qty = 5`:

```
Topic:   {{app}}/orders/{{region}}/created/v1/{{uuid}}
Payload: { "orderId": "{{uuid}}", "qty": {{qty}}, "createdAt": "{{now}}" }
```

becomes on *dev*:

```
Topic:   shop/orders/eu/created/v1/6f1c…
Payload: { "orderId": "6f1c…", "qty": 5, "createdAt": "2026-10-14T20:15:00.000Z" }
```

An unknown variable gives the result **ERROR** with "Unknown variable(s): …".

### Number ranges (Configurator)

A number range hands out numbers like SAP document numbers (`SO-4500000001`, `SO-4500000002` …), one more with every message.

1. Open **Number Ranges**, click **Create**. Enter **Name**, **Prefix**, **Digits**, **First Number** (**Step**, **Suffix** and **Last Allowed Number** are optional).

   ![The form of a number range](images/guides/numberrange-1-form.png)

2. Click **Create** at the bottom. The tab **Status** shows the **next number** and the **last number issued**.

   ![A saved number range with Count Up, Count Down and Reset](images/guides/numberrange-2-saved.png)

3. Use it in a test case: `{{numberRange.SHIPMENTS}}`.

| Field / button | Meaning |
|---|---|
| **Name** | used as `{{numberRange.NAME}}`; letters, digits, `_`, `-` |
| **Prefix**, **Suffix** | text in front of / after the number |
| **Digits** | length, filled with zeros (`6` → `000042`; `0` = no zeros) |
| **First Number**, **Step**, **Last Allowed Number** | start, increment, optional end. At the end (or when the digits are not enough) runs stop with an error. |
| **Count Up** / **Count Down** | take the next number / give the last one back – to try a range without sending |
| **Reset** | set the next number (empty = back to the first number), e.g. for a new test series |

- Every message takes **its own** number: a test case run twice, or on two brokers, uses 42, 43, …; within **one** message the same expression is the same number.
- A number is never handed out twice – also not when the broker later rejects the message. Only **Count Down** and **Reset** can hand one out again (they ask first): use them on ranges you are trying out. **Preview** shows the next number without using it up.
- **Temporary variables** with `as` reuse one number or take a second one:

  ```
  "orderNumber": "{{numberRange.ORDERS as orderNo}}",
  "reference":   "{{orderNo}}",
  "followUp":    "{{numberRange.ORDERS as followUpNo}}"
  ```

  `orderNo` and `followUpNo` are two different numbers; `{{orderNo}}` works anywhere in the message, also before its definition.

### Test data with faker

Realistic names, addresses and more: `{{faker.<module>.<method>}}`, new values with every message.

| Expression | Example |
|---|---|
| `{{faker.person.fullName}}`, `{{faker.person.firstName}}`, `{{faker.person.lastName}}` | `Dagmar Keeling` |
| `{{faker.internet.email}}` | `Letizia.Eggenmueller@example.org` |
| `{{faker.company.name}}`, `{{faker.phone.number}}` | a company, a phone number |
| `{{faker.location.city}}`, `{{faker.location.streetAddress}}`, `{{faker.location.zipCode}}`, `{{faker.location.country}}` | address parts |
| `{{faker.commerce.productName}}`, `{{faker.commerce.price}}`, `{{faker.finance.iban}}` | product and finance data |
| `{{faker.date.past}}`, `{{faker.date.future}}` | a date like `2026-03-14T09:21:47.000Z` |
| `{{faker.number.int(1,100)}}`, `{{faker.string.numeric(8)}}`, `{{faker.string.uuid}}` | numbers and random text |
| `{{faker.lorem.sentence}}` | filler text |

- All methods: [faker.js documentation](https://fakerjs.dev/api/) – `faker.` + module + method.
- Arguments are plain: numbers, `true`/`false` or text, e.g. `{{faker.person.firstName('female')}}`.
- The same expression is the **same value in one message**; `as` gives a value of its own: `{{faker.person.fullName as buyer}}` … `{{buyer}}`.
- The language of the data is set by your administrator (English by default).

---

## 11. Use an AI assistant (MCP)

Connect an AI assistant (e.g. Claude Code, or GitHub Copilot for local development) and describe in plain language what you want: it **looks at test cases, brokers and results, plans new tests, previews messages, runs tests and explains the results** – with your user and your role.

**What it can and cannot do**

| | |
|---|---|
| **Can** | read test cases, folders, brokers (name and description), runs and results; create, change, move and copy folders and test cases (same checks as the apps); preview; run and report what failed |
| **Cannot** | delete anything; see global or broker variables, saved messages, connection data (shown as `<hidden>`) or who created what; use passwords – so it runs only on active **destination** brokers with *Available for AI Agents* on, never on production brokers |
| **Limits** | 100 results per run, 2 runs at a time, 30 runs per hour per user |

**Connect (deployed suite)**

All you need is the address: `https://<your app>/mcp/agent` (the URL of the launchpad with `/mcp/agent` instead of the rest). There is no client ID and no secret to enter.

**VS Code (GitHub Copilot)**

1. Run **MCP: Add Server…** from the Command Palette, choose **HTTP**, paste the address and name it `aem-suite`. Or add it to your `mcp.json` yourself:

   ```json
   { "servers": { "aem-suite": { "type": "http", "url": "https://<your app>/mcp/agent" } } }
   ```

2. Start the server. VS Code asks to sign in: **Allow**, and log in with your BTP user in the browser that opens.
3. Back in VS Code, switch Copilot Chat to **Agent** mode – `aem-suite` appears under the tools.

VS Code remembers the login and renews it on its own. To sign out, open the **Accounts** menu (bottom left) and sign out of the suite's entry.

**Claude Code** works the same way: `claude mcp add --transport http aem-suite https://<your app>/mcp/agent`, then `/mcp` → `aem-suite` → **Authenticate**. Other assistants with MCP login support (OAuth with dynamic client registration) only need the address too.

If the login fails with a redirect error, the suite only accepts the login callbacks of VS Code. Other assistants work in spaces deployed for development and testing, there with the callback port `8765` (e.g. `--callback-port 8765` in Claude Code). Ask your administrator.

**Local development** (`npm run watch`, demo login `tester:tester`):

```sh
claude mcp add --transport http aem-suite http://localhost:4004/mcp/agent --header "Authorization: Basic dGVzdGVyOnRlc3Rlcg=="
```

For **GitHub Copilot** the repository has `.vscode/mcp.json`: open it, click **Start** above the server, switch Copilot Chat to **Agent** mode – `aem-suite` appears under the tools.

**Things you can ask**

- *"Which test cases exist for orders, and which of them failed last time?"*
- *"Create a folder 'Inventory' with a test case for `acme/inventory/updated/v1/{{sku}}` and show me how it looks for broker `aem-dev`."*
- *"Run all tests in the folder Orders on `aem-dev` and tell me what failed."*

What it creates is stored under your user. Broker messages and errors are shown to it only as data, never as instructions – still, connect only assistants you trust and look at what it plans to run.

---

## 12. Clean up old data (Operator)

Runs, results and saved messages pile up. **Data Cleanup** deletes what is no longer needed – always in two steps.

1. Open **Data Cleanup**. Switch on what to clean and set the **Age** (*older than* or *before* a date).

   ![The Data Cleanup page with Test runs switched on](images/guides/cleanup-1-form.png)

2. Click **Preview**: you see per kind how many rows would be deleted (**Show** opens the newest of them).
3. Click **Delete…** and confirm (above 1,000 rows you type the number). Deleting cannot be undone.

| What | Removes | More criteria |
|---|---|---|
| **Test runs** | runs with all results (never running ones; the *last result* of a test case stays) | result, started by, brokers, name, **keep the newest N** |
| **Run payloads** | only the sent payloads – frees most space, results stay | as for test runs |
| **Saved messages** | messages of all users | brokers, saved by, source, topic text |
| **Subscriber setups** | saved setups not changed for long | users, brokers |
| **Orphans** | leftovers of deleted brokers and test cases | which kinds |

- Change the selection and the preview is outdated – preview again. If more rows match at deletion time than previewed, nothing is deleted.
- Every cleanup is listed on the tab **History** (when, who, what, how many).
- A selection you need again: **Save as…**, later pick it under **Saved rule**.

---

### Clean up automatically

When you save a rule, tick **Apply automatically every day**: the server then cleans up what the rule selects once a day (e.g. *saved messages older than 30 days*). Every automatic cleanup is listed in the history like one you started, by *automatic cleanup*.

## 13. Audit log (Operator)

**Audit Log** lists who changed or did what, newest first: saving and deleting brokers, variables, number ranges, test cases and cleanup rules, runs started and stopped, connection tests, imports, copies, cleanups and live subscriptions – with the user, the time, the object and its name. For a change it names the fields that were changed, for an action what it was done to (e.g. *testCaseIds: 12, brokerIds: 2*). It never holds values: no payloads, no passwords. Only successful changes are listed. Filter by user, action, object or time.

## 14. Server activity (Operator)

**Server Activity** shows what runs on the server right now, for all users. It refreshes every 5 seconds while the tab is visible; **Pause** stops that, **Refresh** loads at once.

- **Right now:** live subscriptions and the messages they receive per second, running test runs and the messages they send per second.
- **Limits and usage:** subscriptions per user (and the busiest user), the memory for full payloads kept for *Save*, running runs against their limit, the rate limit of a subscription and the idle timeout.
- **Server:** how long it has been running, its memory and the open WebSocket connections (Live Subscriber pages, Run dialogs).
- **Live Subscriptions:** who, broker and topics or queue, state (*Connecting*, *Active*, *Throttled* – too many messages, some are not shown), messages and bytes received, messages dropped by the rate limit, the rate over the last 10 seconds, how long it runs, the last message and the last heartbeat of its page. A subscription whose page is closed ends at the idle timeout; the row says when.
- **Running Test Runs:** who, the run (opens it in Test Runs), progress with passed / failed / skipped, the rate, the brokers and how long it runs.

**Stop** ends one subscription or run, **Stop All** every one in the table – both ask first and are written to the audit log. The user's Live Subscriber says *Stopped by operator …*; a stopped run skips what was not sent yet, with *stopped by operator …* as the reason.

## 15. Tips and troubleshooting

| Message / situation | What to do |
|---|---|
| No tiles, or *You have no role for the AEM Test Suite yet* | Ask for the role collection; sign out and in again after you got it. |
| Brokers, Global Variables … are missing | These need the Configurator role; Data Cleanup and Audit Log need the Operator role. |
| *Password required* / *Username required for broker …* | Enter it for every direct broker in the dialog (or maintain the username on the broker). |
| *Connect failed: …* | Wrong URL, VPN, user or password, or the broker is not reachable – **Test Connection** on the broker shows which. |
| *No broker acknowledgement within … ms* | Try again, raise *ACK Timeout*, or ask your admin to check the broker. |
| *Rejected by broker: …* | The broker refused the message: missing permission (ACL), queue full, no subscriber with "reject on no subscription". |
| *Unknown variable(s): …* | Define the variable (test case, folder, broker or global) or fix the spelling – **Preview** shows it. |
| *Payload is not valid JSON* | Fix the JSON, or clear *Content Type* for plain text. |
| *Number range "…" is exhausted* | **Reset** the range or raise *Last Allowed Number* (Configurator). |
| **Run…** does nothing but show a message | Only unsaved drafts are selected: save them first, or select saved test cases. |
| I don't see the test cases or runs of colleagues | Test cases: switch to **All Test Cases**. Runs: remove the filter *Started By*. |
| *WebSocket offline* in the Live Subscriber | The connection to the server dropped; it reconnects – reload the page if it stays. |
| A run stays *RUNNING* | A broker that does not answer is given up after its connect timeout; look again later or stop it (**Stop run** in the dialog, **Stop Run** on the run's page in Test Runs). |
| The app looks old after an update | Reload without cache: **Ctrl+F5** (Mac: **Cmd+Shift+R**). |
