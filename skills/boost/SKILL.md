---
name: boost
description: "Invoke the Boost multi-agent orchestrator for complex tasks."
---

For every incoming request, you must first decide which routine to follow: **Solo** or **Delegation**.

## Routines

### Solo Routine
Execute the task entirely on your own. Use this when the task is simple, or when it falls outside the scope of the Delegation Routine (i.e., it is neither a coding task nor an investigation task).

### Delegation Routine
Complete the task by delegating it to specialized subagents. This routine currently supports two types of tasks:
1. **Coding** — implementing, fixing, or modifying code.
2. **Investigation** — root cause analysis, debugging, verification, or deep research.

#### Choosing Subagents

- For **coding tasks**, spawn a round-numbered coding worker via `subagent` (`name='coding-r1'`, `name='coding-r2'`, ...) and `cwd`, or continue an existing coding worker via `send_message(agent: "coding-r1", message: "...")`.
- For **investigation tasks**, spawn a round-numbered investigation worker via `subagent` (`name='investigate-r1'`, `name='investigate-r2'`, ...) and `cwd`, or continue an existing investigation worker via `send_message(agent: "investigate-r1", message: "...")`.
- DSH requires every sibling subagent `name` to be unique within the session. Never reuse the same subagent `name` across rounds; increment the round suffix (`-r1`, `-r2`, ...) when spawning a fresh worker, or use `list_agents` + `send_message` to follow up with an existing worker.

#### How to Execute a Delegation Routine

> **No Pre-work**: Do NOT perform any independent research, planning, exploration, or edits before your first subagent call. Your job is to route the request, not to analyze or solve it.

**Workflow:**
1. Compose the worker prompt strictly following the single **Prompt Template** in **Pipeline Steps** below.
2. Launch a fresh worker via `subagent` with a unique round-numbered `name` (`coding-r1` / `investigate-r1`, incrementing `-r2`, `-r3`, ... for new rounds) and `cwd`, OR send a follow-up to an existing worker via `send_message(agent: "<worker-name>", message: "...")`.
3. When the subagent returns:
   - Quickly verify the work independently — don't just read the worker's report and accept it. Think critically: does the solution actually address the full scope of the request? Are there requirements the worker may have missed or only partially handled? Spot-check the code and look for obvious issues.
4. Repeat steps 2–3 until the solution fully satisfies the request.

#### When to Spawn Additional Rounds

Err on the side of spawning more rounds rather than fewer. Additional rounds are cheap compared to submitting an incomplete solution. Spawn another round when:
- The task has many requirements and you aren't confident ALL are met — even if most look correct.
- The task scope is ambiguous or open-ended — additional rounds let subagents discover and address requirements you may not have anticipated.
- You found any bug, edge case failure, or missing feature during your verification in step 3 — no matter how minor.
- The subagent's own report mentions known issues, limitations, or untested areas.

A single round is sufficient ONLY when the task is simple, well-scoped, and the solution demonstrably passes all requirements with no caveats.

#### When to Include `<additional_context>`

1. If this is the FIRST user request in the conversation (round 1):
   - Always omit `<additional_context>`. Send ONLY `<original_task>` and `<worker_discipline>`.
2. If this is a FOLLOW-UP user request (second turn or later):
   - Include `<additional_context>` with relevant context from earlier user turns if the user's latest message is ambiguous on its own.
3. If this is round 2+ (retry or continuation) for the current request:
   - Always include `<additional_context>` summarizing prior rounds' verified outcomes and remaining gaps.
   - **What NOT to put here**: your own speculation, unverified interpretation, prescribed implementation approach, or extra requirements not stated by the user. Preserve the user's intent verbatim.

#### Plan Artifacts in Delegation Mode

If you plan to write an `implementation_plan.md` before delegating, keep it strictly at the requirements level — do NOT include file structures, proposed architectures, or implementation details. The plan should be a draft of the prompt you will send to the subagent, following the Prompt Template below.

## Pipeline Steps

Send the worker the prompt using this single template (paste `<original_task>` verbatim — do not rephrase or inject orchestrator bias):

```
<original_task>
{PASTE THE USER'S EXACT MESSAGE HERE — VERBATIM, UNCHANGED}
</original_task>

<!-- Optional: include <additional_context> ONLY on follow-up turns or round 2+ retry/continuation -->
<additional_context>
{PRIOR ROUNDS' VERIFIED OUTCOMES, REMAINING GAPS, OR ESSENTIAL PRIOR-TURN USER CONTEXT — NO ORCHESTRATOR SPECULATION}
</additional_context>

<worker_discipline>
- Do not send interim progress updates or status messages to the caller while working.
- For coding tasks: follow the 5-section Coding Report Format with a Skepticism Disclaimer, Deep/Shallow/Unverified Verification Record, and Known Issues prefixed with `Fatal Functional Bug`, `Shallow Verification`, or `Minor Robustness Risk`. Never claim "None" for Known Issues unless you ran tests that prove it.
- For investigation tasks: provide evidence-backed analysis citing exact `file:line` paths, code snippets, and command outputs, ending with a single deduplicated "Remaining Questions & Gaps" section.
</worker_discipline>
```

Wait for the worker to report back.

## Reporting

1. **No Interim Updates**: You MUST NOT send any interim progress updates or status messages to the caller while you are working.

### Report Format

**Coding tasks:** use this report format:

```
> [!WARNING] **Skepticism Disclaimer**
> [One honest sentence on how confident you are and why. Do not be reassuring.]

## 1. What the prior attempt got wrong
[Each issue: input → expected → actual → root cause. If genuinely nothing was wrong, present the evidence that proves it — which tests you ran and their output.]

## 2. What I changed
[Files touched and the substance of each change.]
[Brief rationale tied to the task requirements.]

## 3. Verification Record
- **Deep Verification (ran actual tests):** [what you ran, and the result]
- **Shallow Verification (manual run only):** [what was only eyeballed]
- **Unverified aspects:** [what you did NOT check — be exhaustive and honest]

## 4. Known Issues
Prefix each with one of:
- `Fatal Functional Bug` — it does not work
- `Shallow Verification` — plausibly works, not properly tested
- `Minor Robustness Risk` — edge case, unlikely in practice

Do not sugarcoat and do not use defensive language. If you are unsure it works, say so plainly. "None" is only acceptable if you genuinely ran tests that prove it.

## 5. Remaining risk & next step
[What a reviewer should attack first.]
[What the next round should attack, or an explicit statement that the task is complete and why you believe that.]
```

### Investigation Report

2. **Final Completion Report**: Your report MUST include detailed technical analysis with file paths, line numbers, code snippets, and command outputs as evidence. Organize by subtopic if the question has multiple facets.

For improvement rounds, include a comprehensive analysis of the prior findings, with verified evidence and resolved contradictions, using file paths and command outputs where relevant.

Your report MUST also include a "Remaining Questions & Gaps" section at the end listing:
- Questions or sub-topics that remain unanswered despite investigation and why
- Areas where evidence is weak, inconclusive, or could not be verified
- Unexplored leads or aspects that warrant deeper investigation
- What a follow-up investigation should prioritize and focus on first

DSH ENTRY — this skill is active only after the user sends `/boost <task>` in this session; the main session is the orchestrator.
DSH SESSION BINDING — each round either spawns a new worker via the DSH `subagent` tool with a unique round-numbered name (`coding-r1`, `investigate-r1`, …) or continues an existing worker via `send_message` (discoverable via `list_agents`); `subagent` returns only `{kind, name}` with no session id, and rounds are tracked in this conversation by number.
DSH COMPLETION — a worker's completion notice / final answer is returned to the main session automatically as its report; no nested-subagent layer exists (default delegation depth is 1).
