# Project management

How the team organizes the Hooked project: method, tools, conventions and rituals.
This document is the reference for the team's method and tools.

## 1. Method in one page

| Topic | Choice |
|---|---|
| Method | Scrum, adapted to a student team |
| Sprint length | 1 week (the MVP is due 4 weeks after the start, so shorter sprints give more feedback) |
| Single source of truth | The team's GitHub Project and the issues of the `b45ti3n/Hooked` repository |
| Hierarchy | Epic, then Story, then Task (3 levels maximum) |
| Deadlines | 3 Milestones: Plan, MVP, Final |
| Estimation | Estimate field: 1, 2, 3, 5, 8 (above 8, we split the issue) |

### Why these choices

- **Scrum with 1-week sprints**: short feedback loops, regular planning, visible progress for the three milestones.
- **GitHub Project and issues**: planning, code, pull requests and reviews live in the same place, so no tool to synchronize.

## 2. Repositories

| Repository | Role |
|---|---|
| Main repository [`b45ti3n/Hooked`](https://github.com/b45ti3n/Hooked) | Where the team works: code, branches, pull requests, issues, labels, milestones and the Project |
| Mirror repository | Receives `main` and `dev` automatically once CI passes on them (`.github/workflows/mirror.yml`) |

Rules linked to the synchronization:

- Issues, labels, milestones and the Project exist **only in the main repository**.
- Branch protection is enabled **only on the main repository**. On the mirror it would block the automatic push.
- The synchronization workflow (`.github/workflows/mirror.yml`) is never modified without telling the whole team.

## 3. Roles

| Role | Person | Responsibility |
|---|---|---|
| Product Owner | Anastasia Poirier | Prioritizes the backlog, writes acceptance criteria, validates finished stories |
| Scrum Master | Bastien Vignocchi | Runs the rituals, unblocks the team, keeps the process healthy |
| Developers | Everyone | Estimate, build, test, review each other |

The Product Owner and the Scrum Master are two different people.

## 4. Work breakdown

| Level | Meaning | Example |
|---|---|---|
| **Epic** | A big block of the project, over several sprints | User login |
| **Story** | What a user must be able to do | Create an account |
| **Task** | A concrete piece of work for one person | Create an account: web |

- An Epic has no branch. It is closed when all its sub-issues are done.
- **Epic is a topic, Milestone is a date, Sprint is a week.** One Epic can have sub-issues in several Milestones.
- Decisions are issues too (label `decision`). We decide before we build: a decision issue blocks the work that depends on it.

### Milestones

| Milestone | Due | Content |
|---|---|---|
| Plan | 1 week after the start | Technology selection documents, additional features selection, architecture questions, task breakdown, method and tools |
| MVP | 4 weeks after the start | End-to-end product that can be deployed |
| Final | 17 january | Complete product, documentation, post-mortem, defense |

### Epics of the Plan milestone

| Epic | Goal |
|---|---|
| Technology selection | Choose front-end, back-end and persistence technologies, with exploratory code as proof |
| Additional features selection | Select the catalogue features, with a learning rationale and an owner for each |
| Architecture questions | One significant architecture question per team member |
| Project planning and method | Method and tools, full task breakdown, final check of the deliverables |

## 5. Labels

| Label | Used for |
|---|---|
| `epic` | A big block of the project |
| `story` | A user need |
| `task` | A concrete piece of work |
| `decision` | A choice to investigate, compare and justify |
| `arch-question` | The architecture question of one member |
| `bug` | Something is not working |
| `server`, `web`, `mobile` | Component concerned |
| `blocked` | The issue waits on something |
| `documentation`, `question`, `help wanted`, `duplicate`, `wontfix` | GitHub defaults, kept |

## 6. Issue templates

Stored in `.github/ISSUE_TEMPLATE/`.

| Template | When to use it |
|---|---|
| `epic.md` | A big block of the project |
| `story.md` | A need expressed from the user's point of view, with an end checklist |
| `task.md` | A piece of work for one person |
| `decision.md` | A choice, with options, criteria (including security), evidence and final decision |
| `arch-question.md` | The architecture question of one member |
| `bug.md` | A bug report |

The pull request template is `.github/PULL_REQUEST_TEMPLATE.md`.

## 7. The GitHub Project

### Fields

| Field | Type | Values |
|---|---|---|
| Status | Single select | To do, In progress, In review, Done |
| Priority | Single select | P0 Urgent, P1 Important, P2 Normal, P3 Bonus |
| Sprint | Iteration | 1 week |
| Estimate | Number | 1, 2, 3, 5, 8 (1 is a few hours, 3 is about a day, 8 is about three days) |

### Views

| View | Purpose |
|---|---|
| Backlog | Items without a Sprint, grouped by Epic |
| Priority board | Items by priority |
| Team items | Workload per person (grouped by assignee, Estimate total per group) |
| My items | My work in the current sprint |
| Roadmap | Timeline by Sprint, with Milestones as markers |
| Planning | Items planned for the next sprint |
| Current sprint | The board of the sprint in progress |
| Blocked | Items with the `blocked` label |
| Decisions | All `decision` issues, grouped by Milestone |

### Automations

| Workflow | Effect |
|---|---|
| Auto-add to project | New issues and pull requests of the repository enter the Project |
| Item added to project | Status becomes To do |
| Item reopened | Status becomes In progress |
| Item closed | Status becomes Done |
| Pull request merged | Status becomes Done |
| Code changes requested | Status becomes In progress |
| Auto-archive items | Closed items are archived after 14 days |

### Insights

A chart named "Progress" (stacked area over time, grouped by status) shows the progress sprint after sprint.

## 8. Sprints and rituals

A sprint lasts **1 week**, from Monday to Sunday. Start date of the project: 27 november.

### Sprint calendar

| Sprint | Week | Goal | Milestone due at the end |
|---|---|---|---|
| Sprint 0 | Week 1 | Explore, decide and plan | Plan |
| Sprint 1 | Week 2 | Start a server and front | |
| Sprint 2 | Week 3 | Continue to implement our features | |
| Sprint 3 | Week 4 | End-to-end MVP working and deployable | MVP |
| Sprint 4 and after | Week 5 until the end | Deploy our project | Final |

### How a sprint works

| Moment | What happens | Who |
|---|---|---|
| **Before the sprint (refinement)** | The backlog is ordered by Priority. Each candidate issue has acceptance criteria, an Estimate of 8 at most and its dependencies declared | Product Owner |
| **Planning (day 1)** | The team takes issues from the top of the Backlog view while they fit the capacity. Each one gets the Sprint field and an assignee. Decision issues and the issues that block others come first. A sprint goal is posted as a Project status update | Whole team, led by the Scrum Master |
| **During the sprint** | Work happens from the Current sprint board. Status moves automatically with the workflows. Blockers get the `blocked` label and are raised at the daily | Developers |
| **Review (last day)** | Finished stories are demonstrated and the Product Owner validates them | Whole team |
| **Retrospective (last day)** | What worked, what did not, one or two actions. Each action becomes a `task` issue in the next sprint | Led by the Scrum Master |

### Capacity

- The capacity of a sprint is the sum of the Estimate of the issues the team can finish. The Planning view shows this sum.
- For the first sprints it is an informed guess. From Sprint 2, the reference is the number of points finished in the previous sprint, visible in the Insights chart. We never plan more than that.

### Rules

- Nothing enters a running sprint unless the Product Owner and the Scrum Master agree, and an issue of similar size leaves it.
- An issue not finished at the end of the sprint goes back to the Backlog (Sprint field emptied), is re-estimated and planned again. It is never carried over silently.
- Each person's load is checked in the Team items view before the sprint starts, so the work is shared fairly.

### Sprints in GitHub

| Need | Where |
|---|---|
| Sprint field | Iteration field, 1 week |
| Plan the next sprint | View Planning (`sprint:@next`) |
| Follow the sprint in progress | View Current sprint (`sprint:@current`) and view My items |
| See the sprints over time | View Roadmap, Sprint as dates and Milestones as markers |
| Measure progress | Insights chart "Progress" |

### Rituals

| Ritual | When | Duration | Output |
|---|---|---|---|
| Planning | Start of the week | 1h | Sprint backlog and sprint goal |
| Daily | Every day (or written update) | 10 min | Blockers visible |
| Review and retrospective | End of the week | 45 min | Demo, validated stories, one or two improvement actions |

## 9. Working rules

1. All work is an issue, with one person assigned.
2. An issue is 8 points at most, otherwise we split it.
3. Every issue has an assignee, a Milestone, a Sprint and an Estimate, and its dependencies are declared (Relationships, Blocked by).
4. A blocked issue gets the `blocked` label and is mentioned at the daily.
5. A pull request closes at least one issue (`Closes #number`) and needs one reviewer.
6. A story is Done only when its end checklist is ticked and the Product Owner validated it.
7. Issues that change no file in the repository (planning, meetings, decisions without a document) have no branch and are closed by hand.

### End checklist of a story

- [ ] Texts available in both languages
- [ ] Accessibility checked
- [ ] API description up to date
- [ ] Documentation up to date
- [ ] Tested
- [ ] Validated by the Product Owner

## 10. Branches, commits and pull requests

### Branch names

`type/number-component-short-title`

| Label of the issue | Prefix | Example |
|---|---|---|
| `story`, `task` (new feature) | `feat/` | `feat/21-web-create-account` |
| `bug` | `fix/` | `fix/34-server-login-error` |
| `documentation`, `decision`, `arch-question` | `docs/` | `docs/8-backend-technology-choice` |
| `task` for setup or tooling | `chore/` | `chore/12-add-issue-and-pr-templates` |
| Prototype to explore a technology | `poc/` | `poc/5-server-framework-candidates` |

Rules: lowercase, words separated by hyphens, no accents, 5 words at most after the number. The number is the issue number. The component is optional and omitted when the issue touches several components.

### Commits

`type: message`, with the same types as the branches. Example: `feat: add account creation form`.

### Pull requests

- Use the pull request template and write `Closes #number`.
- One reviewer minimum, who is not the author.
- `main` is protected: no direct push, pull request and approval required.

## 11. Milestone 1 deliverables and where to find them

| Deliverable | Where |
|---|---|
| Three technology selection documents | Decision issues of the Epic "Technology selection" |
| Selection of additional requirements | Epic "Additional features selection" |
| Architecture question of each member | `[Arch]` issues of the Epic "Architecture questions" |
| Task breakdown of the whole project | The GitHub Project (every issue assigned, scheduled, estimated, with dependencies) |
| Project management method and tools | This document |
