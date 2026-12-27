# Design and technology decisions

The brief asks for AI agents that really work together on a bank onboarding case, and for a safe path towards autonomy. One principle shaped every choice:

> **Agents advise. Code decides what is allowed. Only an authorised decision leads to an action.**

In a bank, a wrong approval costs far more than a slow one. So whenever something is missing, unclear or broken, the case goes to a person or the review stops without a decision.

## How the agents work

| Decision | Why | What we gave up |
|---|---|---|
| **Five agents with one job each:** supervisor, document, identity, risk, recommendation | Each has its own goal, input, output and prompt, so it can be tested and blamed separately. One large prompt would hide where a mistake came from | More model calls, so more cost |
| **Supervisor pattern:** specialists report to the supervisor, never to each other | Every hand-off goes through one place, where code checks it | Agents cannot discuss a case freely |
| **The three specialists run in parallel** | Their checks do not depend on each other, so the wait is as long as the slowest one, not the sum | Shared state needs care: each agent writes only its own field |
| **Code finds facts, agents judge them** | Comparing dates and names must be exact and repeatable. AI is useful for unclear cases, such as a slightly different name | Each new fact check has to be coded |
| **Agents must cite evidence** | An answer that points to a check or finding that does not exist is rejected. This catches invented facts and makes each result explainable | Some answers need a second try |
| **Agents have no tools** | They only need to judge the facts they receive. Without tools, a manipulated agent cannot do anything | Agents cannot look up more information |

## How a decision is made safely

| Decision | Why | What we gave up |
|---|---|---|
| **A recommendation is not a decision** | The action accepts only an outcome authorised by the policy or a person. TypeScript refuses a plain recommendation | One more step in the workflow |
| **The policy is code, not a prompt** | It reads the original risk flags itself. Even if every agent is fooled into "approve", a flagged case still goes to a person | Changing a rule needs a code change |
| **The system never rejects a customer by itself** | A rejection affects a person's life and may need to be justified, so a human makes it | Clear rejections still take a reviewer's time |
| **Two tries, then stop** | An invalid answer goes back with the reasons. If the provider is down, a backup model is tried. Endless retries would only add cost | A longer outage means starting the review again |
| **Fixed limits:** 15 seconds per call, 35 per agent, 3 minutes per review | The workflow always ends, and its highest cost is known | A slow but good answer can be lost |

## Technology

| Choice | Why this one | Instead of |
|---|---|---|
| **LangGraph.js** | Parallel steps, typed state, and pausing for a person and continuing later, even after a restart | Our own engine, where saving and resuming would take most of the time |
| **PostgreSQL** | Reviews are related records that need transactions. The database itself blocks two active reviews of one case | SQLite, which is simpler but weaker when many reviews write at once |
| **Audit tables apart from LangGraph's saved state** | Saved state lets the program continue. Our tables let people see what happened | One store, which would tie the audit record to a library's format |
| **Zod contracts in a shared package** | One definition gives both the TypeScript types and the check at run time. TypeScript alone cannot check what a model returns | Separate types in frontend and backend, which drift apart |
| **OpenAI behind an interface, with a mock** | Anyone can run it without a key, tests are repeatable, and the provider can be replaced | Calling the provider directly from the agents |
| **Server-Sent Events** | Updates flow only from server to browser, over plain HTTP, and the browser reconnects by itself | WebSockets, which add two-way traffic we do not need |
| **Background reviews:** 5 run, 50 wait | The screen answers at once, and the provider's rate limit is protected | One long request, or a queue service that is too much for this size |
| **Worker threads for name screening only** | Comparing 50,000 names would block the server. Model calls only wait for the network, so they do not need threads | Everything on the main thread |

## Project structure and Docker

- **One repository, two applications.** `apps/web` and `apps/api` are built and run separately and share only `packages/contracts`. Two repositories would mean publishing that package for every change.
- **A modular backend, not microservices.** The agents always run together, so separate services would add network failures and no benefit yet.
- **One image for each side.** nginx serves the dashboard and passes `/api` on. The API has no open port of its own.
- **Fast builds.** Packages are installed before the code is copied, so a code change does not install them again.

## Left out on purpose

| Not built | Add it when |
|---|---|
| Login and roles | Before any real data or shared use. This is the largest gap: reviewers type their own name today |
| Durable queue and several API copies | One server is not enough, or no review may be lost in a restart |
| Policy search (RAG) | The bank's rules become too many to keep in code |
| Kafka, Kubernetes, microservices | A measured need appears |

The [future scope](FUTURE_SCOPE.md) has the full plan.

## Moving towards autonomy

Both required modes run the same workflow, and only the policy differs. More autonomy therefore means relaxing one tested rule at a time, not rebuilding the agents. We would do that only after comparing the system with human reviewers on a large labelled set. Six sample cases prove that the workflow works, not that a real model is accurate.

The [README](../README.md#ai-tools-and-personal-decisions) says which AI tools were used and which decisions were made personally.
