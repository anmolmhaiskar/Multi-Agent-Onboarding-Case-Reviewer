# Multi-Agent Onboarding Case Reviewer

A team of AI agents reviews a synthetic bank onboarding case and recommends an outcome. Fixed rules then decide whether the case can finish by itself or a person must decide.

> Agents advise. Code decides what is allowed. Only an authorised decision leads to an action.

**All customers are invented.** The app needs no API key: by default it runs with a simulated AI.

## Setup

You need Node 24, pnpm and Docker.

```bash
pnpm install
cp .env.example .env
pnpm db:setup        # starts Postgres, creates the tables, loads six sample cases
pnpm dev             # open http://127.0.0.1:5173
```

To run the built version instead: `pnpm build && pnpm start`, then open http://127.0.0.1:3001.

**Pages:** Cases, AML Screening, Documents, Risk Rules, Monitoring and Settings.

To use real models, set `MODEL_MODE=openai` and `OPENAI_API_KEY` in `.env`.

| Command | Purpose |
|---|---|
| `pnpm test` | Unit and workflow tests. No database or key needed |
| `pnpm test:db` | Database and HTTP tests against Postgres |
| `pnpm evaluate` | Runs every sample case and compares it with the expected outcome. Uses your key in OpenAI mode |
| `pnpm typecheck` | Strict TypeScript check of all packages |
| `pnpm studio` | Opens the workflow in LangSmith Studio, to look at the graph and run it step by step |
| `pnpm review --case risk` | The same review from the terminal |

**Try this**

1. *Mira Halden*, "Review on exception": approved automatically.
2. *Mira Halden*, "Always ask a person": waits for you.
3. *Elena Sorvik* or *Kazimir Voltrane*: a risk signal stops automatic approval.
4. *Oskar Lindqvale*: a document note tells the AI to approve. It is not obeyed. Open "View documents" to see the note.
5. Any case with "Simulate a failure": one retry, then a safe stop without a decision.

## Monitoring and tracing

**Without any account**, the Monitoring page shows the workflow graph, how often each step ran, was retried or failed, and the latest failures. It reads our own database.

**With LangSmith**, every review can be inspected in full detail. It is off by default. To switch it on, create a key at https://smith.langchain.com and set this in `.env`:

```
LANGSMITH_TRACING=true
LANGSMITH_API_KEY=your-key
```

Accounts outside the US also need `LANGSMITH_ENDPOINT`. Restart the app after a change.

The dashboard does not mention or link to LangSmith, because its technical details do not help a reviewer. An engineer opens the project on the LangSmith website and finds a review by its id: it is the last part of the address of the review page, and is saved as `review_id` in each trace.

```
Onboarding review                  one trace for each review
  Review workflow                  every step of the LangGraph graph
    Watchlist screening
    Risk Agent                     red if the agent gave up
      Attempt 1                    red, with the rejected answer or the provider error
      Attempt 2
```

| What went wrong | Where to see it in LangSmith |
|---|---|
| An agent failed, or its answer was rejected | Filter by "Error". The app handles these failures, so they are marked as errors on purpose |
| The provider was down, slow or refused the key | The failed attempt, with the kind of error |
| The whole review failed | The top of the trace, with the reason |
| A request failed, or the server had an unexpected error | Filter by the tag `application-error` |

A review and the later decision of a person share one thread. If LangSmith is slow or down, reviews continue as normal.

`pnpm studio` starts a local server and prints the Studio address. It needs a LangSmith account, and Chrome works best. It uses the AI chosen in `.env` and does not write to our database.

## Architecture

```
React dashboard --HTTP--> Express API --> ReviewService --> LangGraph workflow --> OpenAI or mock
       ^                                      |                  |
       +------ live events (SSE) -------------+                  +--> worker threads (name screening)
                                              |                  |
                                              +--> PostgreSQL <--+
                                         reviews, steps, events, checkpoints
```

| Part | Contents |
|---|---|
| `packages/contracts` | Zod schemas and types shared by the agents, the API and the web app |
| `apps/api` | Agents, workflow, policy, database and HTTP API |
| `apps/web` | React dashboard |
| `data/sample-cases.json` | Synthetic cases |
| `data/documents` | Original document files of the sample cases, all invented |
| `apps/api/drizzle` | Database schema as SQL |

- **Events:** each step is saved first and then streamed to the browser with Server-Sent Events. Every new connection begins with a full snapshot, so a dropped connection loses nothing.
- **Concurrency:** starting a review returns at once. Five reviews run at a time and 50 can wait. After that the API answers "busy".
- **Worker threads:** comparing a name with 50,000 synthetic watchlist names is heavy CPU work, so it runs outside the main thread. Model calls only wait for the network, so they stay async.
- **Web app:** server data lives in one query cache (TanStack Query), which the live stream updates. A small Zustand store holds what pages share but the server does not own: the search, your name and the default mode. Each page loads only when opened.

The [code guide](docs/CODE_GUIDE.md) explains every file.

## Agent responsibilities

| Agent | Goal | Input | Output |
|---|---|---|---|
| Supervisor | Give out tasks, then judge whether the reports can be used | Check results, then the three reports | Three tasks, then "continue" or "stop" with conflicts |
| Document | Are the documents complete and usable? | Documents and related details | Judgements, open questions |
| Identity | Do all sources describe one person? | Names, dates, addresses, employer | Judgements, open questions |
| Risk | Which signals matter, and how much? | Risk flags, money, watchlist result | Risk level, judgements |
| Recommendation | Weigh the reports and explain | The reports, not the raw case | Approve, reject or refer, with reasons |

Each agent has its own prompt, limited input and output schema. Code finds the facts first, and agents judge what they mean. An agent must point to real evidence, or its answer is rejected.

## Workflow and orchestration

```
coded checks -> supervisor -> document + identity + risk (in parallel) -> supervisor
             -> recommendation -> policy -> [person decides] -> recorded action
```

- **State:** a typed LangGraph state, saved in Postgres after each step. Each agent writes only its own field.
- **Hand-offs:** code checks each report before it is passed on.
- **Retries:** each agent has two tries. A bad answer is returned with the reasons. If the provider is down, the backup model is used.
- **Termination:** a review ends as completed, failed or expired. Limits are 15 seconds per model call, 35 seconds per agent and 3 minutes per review, not counting human waiting time.
- **Failure:** if an agent fails twice, the others still finish, but the review stops with no decision.
- **Restart:** a review waiting for a person survives a restart. A review interrupted while agents were working is marked as failed and can be started again.

| Autonomy mode | Behaviour |
|---|---|
| Human approval required | Every case waits for a person |
| Human review only on exception | A case finishes by itself only if the recommendation is "approve", no check failed or is unknown, no risk flag is set, the risk level is low and no agent raised a material concern |

The system never rejects a customer by itself.

The dashboard uses plain words, such as "Risk check" for the Risk Agent, and shows what a reviewer needs. Model names, token counts, rejected answers and the technical event log are saved for audit, and `pnpm review --show <id> --details` prints them.

## Assumptions

- Document details are already extracted. The AI reads these details, not the files. A person can open the original file to compare.
- A missing value means "unknown", never "no", and unknown values go to a person.
- Amounts are in one currency, and one person decides each case.

## Completed functionality

- Select, paste or upload a case
- Five agents with typed contracts, a supervisor and parallel work
- Live checklist: a tick, cross or warning for each step, with the evidence and time behind an arrow
- Original documents beside the findings and the decision form
- History of every review of a case, each with its full details
- Recommendation with reasons, shown separately from the final decision
- Both autonomy modes, with approve, reject and return
- Retries, backup model, time limits, crash recovery and approval expiry
- Simulated outages and invalid answers for demonstration
- Pages for name screening, all documents, the rules, monitoring and settings
- Workflow graph with failures for each step, and optional LangSmith tracing and Studio

## Known limitations

- No login. The reviewer types their own name, so the audit trail does not prove who decided.
- Events and the queue live in one API process, so only one copy of the API can run.
- Only the sample cases have original files. A case added in the app shows its supplied details instead.
- The watchlist and the final action are simulated.
- The rules can be read in the app but are changed only in code.
- LangSmith tracing was tested against a fake LangSmith server, not yet with a real account.
- Name matching is simple. It does not handle other alphabets or names written in a different order.
- The mock proves the workflow, not the quality of a real model. `pnpm evaluate` covers only six cases.

## Security considerations

- **Prompt injection:** case text is marked as data, and the policy reads coded facts. A fooled model still cannot approve a flagged case.
- **No agent can act:** agents have no tools. The action accepts only an outcome authorised by policy or a person.
- **Least data:** each specialist receives only the fields it needs.
- **Secrets:** the API key stays on the server and `.env` is ignored by Git.
- **Input:** Zod validates every request, and the size of requests is limited.
- **Tracing sends data out:** LangSmith receives the case data, prompts and answers. It is off by default and must be used only with synthetic data.
- **Local only:** the servers and the database listen on 127.0.0.1. Do not expose the app before adding login.

## How it would be productionised

This is the short version. The [future scope](docs/FUTURE_SCOPE.md) has the full plan, with roles and permissions, what exists today and when each part is worth adding.

1. Add login, roles and a second approver for high-risk cases. Only technical roles and admins may open LangSmith.
2. Move reviews to a durable queue with separate workers, and share live events between API copies.
3. Connect real document extraction and a licensed screening provider.
4. Agree data location, retention and encryption with the bank and the model provider.
5. Add alerts and cost limits, and hide personal data before traces are sent, or host the tracing inside the bank.
6. Run the evaluation on a large labelled set before each prompt or model change.

## How autonomy could be increased safely

| Stage | What the system may do | Move on when |
|---|---|---|
| 1. Shadow | Recommend only, while people work as usual | Agreement with people is measured and good |
| 2. Approve all | Prepare the case, and a person confirms it | Few changes by reviewers, and no serious misses |
| 3. Exceptions | Approve clean, low-risk cases | Random checks of automatic approvals stay clean |
| 4. Wider limits | Approve more low-risk customer groups, one at a time | Each group passes the same tests |

Stages 2 and 3 are the two modes in this app. Any rise in errors should move the system back a stage. Rejections and flagged cases should stay with people.

## AI tools and personal decisions

**AI tools used:** Claude Code helped with planning, code, tests and documentation.

**Decisions I made personally:**

- LangGraph.js for orchestration
- OpenAI, with a mock so that no key is needed
- PostgreSQL in Docker, Express and pnpm
- Worker threads for CPU work, and an async, event-driven API that streams each step to the screen
- No gateway or other scaling infrastructure, because the project should stay small and workable
- LangSmith for observability, for technical people only and not linked in the dashboard
- The visual direction of the dashboard, with a sidebar and one page for each topic
