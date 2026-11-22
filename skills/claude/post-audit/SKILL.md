---
name: post-audit
description: Check the build against the spec - list every requirement in the pinned specs and docs, find evidence for each (a file, test or View) or mark it missing, and write audit-report.md with a coverage figure pinned to the System Overview. Use for "post-audit <project>" or "did we build what the specs say?".
description_experimental: Check the build against the spec - list every requirement in the pinned specs and docs, find evidence for each (a file, test or View) or mark it missing, write audit-report.md with a coverage figure pinned to the System Overview, and raise a Gap for each miss. Use for "post-audit <project>" or "did we build what the specs say?".
---

# post-audit

> If the spatial-views MCP tools are not available, stop and tell the user to enable the spatial-views MCP server (and to check the WSL form on Windows). Do not write your own MCP client or call the CLI directly.

## Start: pick the project
1. `list_projects`, then `use_project` with the project's name. If it isn't listed, or you can't tell which one is meant, stop and ask (a new project starts with `pre-audit`).
2. Every tool now works on that project only, and reads only its sources (`list_sources`). A path outside them is refused: don't look for another way in, ask for the folder to be added with `add_source`.

`post-audit <project>`: did we build what the specs say?

Use the `spatial-views` MCP tools. The sources are only read.

## Spec format
Call `get_project` once and read its spec_format (Settings → Project → Spec format). Read and write specs in that format only:
- **spatial-views**: the specs are PRD, MDD and Gap docs (`specs/prd/`, `specs/mdd/`, `specs/gaps/`). A Gap here is a doc: title, intent, modules, acceptance.
- **openspec**: the specs are `openspec/specs/<capability>/spec.md`, and proposed work is a change in `openspec/changes/<id>/` (`proposal.md`, `tasks.md`, delta specs under `specs/`). Don't write PRD, MDD or Gap docs.

## Steps
1. `get_project`, `list_sources` and `list_pins`. The pinned specs and docs are what you audit against.
2. **Requirements.** Read each pinned spec and doc: OpenSpec requirements, PRD and SDD statements, PBI acceptance criteria, and documented endpoints, queues and flows. List each requirement once, with an id (for example `R1`) and where it is stated (`<source_id>:<path>` and the heading or line).
3. **Evidence.** For each requirement, look for evidence:
   - **file**: the code that does it (`scan_source` routes, queues and DB use, then the file and line);
   - **test**: a test that checks it;
   - **View**: the module, connection or sequence message that shows it.
   Mark each requirement **met** (evidence found), **partial** (some of it, and say what's missing) or **missing**. A requirement is never met without evidence.
4. **Coverage.** Coverage is met / total, as a percentage. Count partial as not met, and give its count separately.
5. **Report.** `save_report`, named `audit-report`:
   - a header line: the date, the project, and coverage `N% (met/total)`, with partial and missing counts;
   - a table: id, requirement, where it is stated, status, evidence;
   - a list of the misses.
   It is pinned to the System Overview.
<!-- experimental -->
6. **Gaps.** For each missing or partial requirement, `create_gap` on the modules that should hold it. Use the requirement as the title and the evidence (or its absence) as the `intent`. Check `list_gaps` first so you don't raise a Gap twice.
<!-- /experimental -->
7. **Record.** `record_audit` with `kind: "post-audit"` and `report: "audit-report"`.
<!-- experimental -->
8. Report the coverage figure, the misses and the Gaps raised.
<!-- /experimental -->
<!-- default -->
8. Report the coverage figure and the misses.
<!-- /default -->

## Rules
- Quote requirements as they are written. Don't reword them to fit the code.
- Every "met" cites a file and line, a test, or a View.
<!-- experimental -->
- Never fix code in an audit. A miss becomes a Gap.
<!-- /experimental -->
<!-- default -->
- Never fix code in an audit. Report the miss.
<!-- /default -->
- Never write to a source.
