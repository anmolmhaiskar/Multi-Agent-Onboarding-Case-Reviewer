# Future scope

This version proves the core idea: several AI agents review a synthetic case, fixed rules decide what is allowed, and a person stays in charge. This document lists what we left out on purpose, why, and how we would add it.

**Nothing on this page is built yet**, unless the "Today" column says so.

## 1. The plan at a glance

| Phase | Goal | Main work | Finished when |
|---|---|---|---|
| 1. Controlled access | We know who did what | Login, roles, technical access to LangSmith | No action is possible without a verified user and the right role |
| 2. Safe for real data | Real customers can be handled | Personal data protection, real documents, licensed screening | The bank's security and compliance teams approve it |
| 3. Reliable at scale | Many reviews at once | Durable queue, several servers, metrics and alerts | A server can stop at any moment and no review is lost |
| 4. Smarter agents | Better advice, less manual work | Policy search, controlled tools, follow-up drafts | Quality is measured and better than before |
| 5. More autonomy | Fewer simple cases for people | Wider automatic approval, step by step | Each step meets its safety targets |

The order matters. More autonomy without access control and measured quality would not be safe.

## 2. Login and roles (RBAC)

RBAC means role-based access control: what you can see and do depends on your role.

**Today:** there is no login. Reviewers type their own name, so the record does not prove who decided. The app listens only on the local computer. LangSmith is not linked anywhere in the app.

### Who may do what

| Action | Reviewer | Senior reviewer | Auditor | Technical support | Admin |
|---|:-:|:-:|:-:|:-:|:-:|
| See cases, documents and reviews | Yes | Yes | Yes | No | No |
| Start a review, decide a normal case | Yes | Yes | No | No | No |
| Decide a high-risk case, as second person | No | Yes | No | No | No |
| See the full audit record | No | Yes | Yes | No | No |
| See the Monitoring page | Yes | Yes | Yes | Yes | Yes |
| **Open LangSmith traces and Studio** | **No** | **No** | **No** | **Yes** | **Yes** |
| Suggest a rule change | No | Yes | No | No | Yes |
| Approve a rule change (not one's own) | No | Yes | No | No | Yes |
| Manage users and roles | No | No | No | No | Yes |

Admins manage the system but do not decide cases. This separation of duties means that nobody can give themselves a role and then approve a customer.

### Why LangSmith is only for technical roles

LangSmith shows prompts, raw answers and error details. This helps an engineer to find a fault, but it does not help a reviewer to decide. Traces can also contain customer data, so fewer people should see them.

### How we would build it

1. **Login** through the bank's own identity provider (OpenID Connect) with multi-factor login. We would not store passwords.
2. **Roles** come from the identity provider. The API checks the role on every request. Hiding a button in the browser is not protection.
3. **Decisions** use the verified user from the login, not a typed name.
4. **Two people** must agree on high-risk cases, and the second must be a different person.
5. **LangSmith** has its own accounts. Only technical roles are invited, ideally through the same login. A link in the app would appear only for these roles, and the API would refuse it for everyone else.
6. **Tests** try every action with every role, including the forbidden ones.

Access to traces should also be recorded and time-limited, and personal data hidden before a trace is sent (section 3).

## 3. Security and personal data

| Topic | Today | Next step |
|---|---|---|
| Personal data in traces | Off by default, synthetic data only | Hide personal data before sending, or run the tracing tool inside the bank |
| Data sent to the AI provider | Each agent gets only the fields it needs | Agree data location, retention and no training use with the provider |
| Encryption | Local database, no encryption | Encrypt connections and storage, with managed keys |
| Retention | Records are kept | Delete or anonymise after the legal period |
| Audit record | Saved step by step in our database | Make changes detectable, for example with write-once storage |
| Secrets | `.env` on the server | A secret manager with regular key changes |
| Overuse | At most 5 reviews run and 50 wait | Limits for each user |
| Prompt injection | Case text is marked as data, and fixed rules have the last word | Regular attack tests with new examples |

## 4. Agents and AI

| Idea | Today | Next step |
|---|---|---|
| **Reading documents** | Details are supplied with the case, and people can view the original | OCR and extraction, with a confidence for each field and a comparison with the application |
| **Real screening** | An invented watchlist | A licensed provider for sanctions, politically exposed persons and negative news |
| **Name matching** | Simple spelling similarity | Other alphabets, name order and known variants |
| **Policy search (RAG)** | Rules are in code | Agents find the right part of the bank's policy and quote it. Fixed rules still decide |
| **Tools for agents** | None. Agents only judge the facts they receive | A short list of allowed read-only tools with checked inputs, time limits, a maximum number of calls and detection of repeated calls |
| **Follow-up questions** | The supervisor can report a conflict | The supervisor may ask one agent one more question, with a fixed limit |
| **Follow-up message** | Next steps are suggested | The AI drafts a request for missing documents. A person sends it |
| **Company customers** | People only | Agents for owners, company structure and registers |

## 5. Quality and evaluation

**Today:** `pnpm evaluate` runs six sample cases and compares the results with what we expect.

- **Larger test set:** hundreds of labelled synthetic cases, including rare and difficult ones.
- **Useful measures:** missed risks, false alarms, rejected answers, time and cost. A missed risk counts most.
- **Check before release:** a new prompt or model must pass the test set first. Prompt versions are already saved with each step.
- **Learning from people:** record why a reviewer disagreed with the AI, and add such cases to the test set.
- **Fairness:** compare results between groups of customers, and investigate differences.
- **Changes over time:** raise an alert when the AI starts to behave differently.

## 6. Reliability and scale

| Topic | Today | Next step | Add it when |
|---|---|---|---|
| Queue | In memory, in one process | A durable queue with separate workers | Reviews must survive any restart, or one server is not enough |
| Several servers | One copy of the API only | Shared live events, and a lease so that only one worker handles a review | The service must stay up during updates |
| Interrupted review | Marked as failed and started again | Continue from the last saved step | Reviews become long or expensive |
| AI provider down | One retry with a backup model, then a safe stop | A circuit breaker that pauses calls, and a second provider | Outages affect daily work |
| Cancel | Not possible | A cancel button for running reviews | Reviews take longer |
| CPU-heavy work | Worker threads in the API | A separate worker service | Document reading is added |
| Metrics | Monitoring page from our database, optional LangSmith | OpenTelemetry with dashboards and alerts | Someone is on call |
| Cost | Tokens are saved for each step | Budgets for each review and month, with alerts | Real models run every day |
| Delivery | Manual start | Automatic tests on each change, container images, a test environment and quick rollback | More than one person works on the code |

We would not add Kafka, Kubernetes or microservices only because they are common. Each adds work, so there should be a measured need first.

## 7. Better for reviewers

- Upload original documents when adding a case, and use a form instead of JSON
- Assign cases to reviewers, with priorities and deadlines
- Notify people when a case waits for them or will soon expire
- Save preferences to the user's account, so that they work on every computer
- Search and filter by date, risk and outcome
- Export a review as a PDF for auditors
- Change rules in the app, with approval by a second person, a version history and a test run before use
- More languages, and a full accessibility check

## 8. More autonomy, step by step

| Stage | What the system may do | Move on when |
|---|---|---|
| 1. Shadow | Recommend only, while people work as usual | Agreement with people is measured and good |
| 2. Approve all (**available today**) | Prepare the case, and a person confirms it | Few changes by reviewers, and no serious misses |
| 3. Exceptions (**available today**, synthetic data only) | Approve clean, low-risk cases | Random checks of automatic approvals stay clean |
| 4. Wider limits | Approve more low-risk customer groups, one at a time | Each group passes the same tests |

These safety rules would apply at every stage:

- **Emergency stop:** one switch sends every case to a person.
- **Random checks:** people review a share of the automatic approvals.
- **Automatic step back:** if errors rise above a limit, the system returns to the previous stage.
- **Always a person:** rejections and cases with a risk flag are never decided by the system alone.
- **Real actions:** opening an account needs an authorised decision and must be safe to repeat, so that one approval can never open two accounts.
