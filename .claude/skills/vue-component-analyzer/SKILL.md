---
name: vue-component-analyzer
description: Analyze Vue 3 component structure and suggest performance and code-reuse optimizations (component extraction, composables, shared utilities, reactivity and rendering costs). Use when the user asks to analyze, audit, or review Vue components, or asks where to refactor or speed up the frontend. Read-only - it produces a prioritized report and does not edit files.
---

# Vue Component Analyzer

Produce a **prioritized, evidence-backed report** of performance and reuse opportunities in the Vue 3 frontend (`client/src`). This skill **analyzes and suggests only**. If the user then asks to apply changes, delegate any `.vue` edits to the `vue-expert` subagent (CLAUDE.md rule).

How this differs from `/optimize`: `/optimize` deletes and rewrites code across the whole stack. This skill only reads Vue code and reports on its structure.

## Step 1 - Scope

- No argument: analyze all of `client/src` (views, components, composables, utils).
- Path or component name given: analyze that target, but still check the rest of the codebase for duplicates of it.

## Step 2 - Run the scanner

```bash
node .claude/skills/vue-component-analyzer/scripts/scan.mjs client/src > /tmp/vue-scan.json
```

Run it from the repo root. You can pass specific files or directories instead of `client/src`. The JSON contains:

- `components[]`: per-file line counts (template/script/style), counts of refs, computed, watchers, v-for and v-if, the child components used, and `findings[]` with line numbers
- `reuse.duplicateFunctions`: `format*`/`get*`/`calc*`-style helpers defined in more than one file
- `reuse.duplicateStyleRules`: identical CSS declaration blocks that appear in more than one file
- `reuse.sharedClasses`: template class names used in 3 or more files, which points to repeated UI shells
- `ruleTotals`: count of findings per rule

**The scanner uses regex heuristics and will report false positives.** Treat every hit as a candidate. Open the code and confirm it before you put it in the report.

## Step 3 - Verify and dig deeper

Read the flagged regions and the largest components. Check for the issues below. Some of them the scanner cannot detect.

### Performance

| Check | What to look for | Typical fix |
|---|---|---|
| Method calls in template | `{{ getX(item) }}` or `:class="fn()"` inside a `v-for` reruns on every render | `computed`, or precompute a derived array/map in a computed |
| Inline computation in v-for | `v-for="x in items.filter(...)"` | Move it into a `computed` |
| v-for + v-if on the same element | Filters during render and has precedence pitfalls | Filter in a `computed`, or wrap the loop in a `<template>` |
| Keys | Missing key, or `:key="index"` on lists that reorder or filter | Stable ids (`sku`, `id`, `month`) - see CLAUDE.md |
| O(n*m) lookups | `.find()` inside a loop or computed over another list | Build a `Map` in a computed and look items up by key |
| Repeated array passes | `.filter().filter().map()` over the same data in several computeds | One shared intermediate computed |
| Over-reactivity | Large static arrays or config in `ref`/`reactive`; deep watchers on big objects | Plain `const`, `shallowRef`, `markRaw`, or watch specific getters |
| Watchers that should be computeds | A `watch` that only assigns a derived value | `computed` |
| Refetch storms | Several filter refs watched together, each change firing a request | Debounce the refetch, or fetch once in a shared composable |
| v-if vs v-show | Expensive subtrees toggled often (tabs, modals) | `v-show` when toggled often, `v-if` when rarely shown |
| Big custom SVG charts | Path or point math done in the template | Precompute coordinates in a computed; use `v-memo` on static rows |
| Leaks | `addEventListener`/`setInterval` without cleanup in `onUnmounted` | Add cleanup, or use a composable that owns its lifecycle |
| Heavy routes / modals | Large components imported eagerly | `defineAsyncComponent` / lazy route `() => import(...)` |

### Code reuse

| Signal | Suggest |
|---|---|
| The same helper (`formatDate`, `formatCurrency`, percentage math) in more than one file | Move it into `client/src/utils/`. Check whether `utils/currency.js` already covers the case |
| Repeated script logic (fetch on filter change, loading/error refs, sorting/pagination) | A composable in `client/src/composables/` (follow the `useFilters.js` style) |
| Repeated template shell (modal overlay/header/close button, stat cards, tables, status badges) | A base component with slots, e.g. `BaseModal.vue` with `header`/`default`/`footer` slots |
| Same CSS blocks across scoped styles | Move them into global styles in `App.vue`, or keep them in the extracted base component |
| Repeated inline SVG icons | An icon component, or a small icon map |
| Component over 500 lines, or with several unrelated sections | Split it into child components along those section boundaries |
| Props drilled through 2 or more levels | `provide`/`inject`, or a composable |

## Step 4 - Prioritize

Score each confirmed issue:

- **Impact**: High = runs per render or per list item, or removes duplication in 3 or more files. Medium = a single hot path, or 2 files. Low = cosmetic or a one-off.
- **Effort**: S (< 30 min), M (a few hours), L (refactor across many files).

Order the report by impact first and effort second, so cheap high-impact fixes come first. Drop anything you could not verify, or move it to a "Possible" list.

## Step 5 - Report format

```markdown
# Vue Component Analysis - <scope>

## Summary
<2-4 sentences: overall health, biggest wins, counts by category>

## Top recommendations
### 1. <Title>  [Impact: High | Effort: S | Category: Performance/Reuse]
**Where:** `client/src/views/Foo.vue:123`, `client/src/components/Bar.vue:45`
**Problem:** <what and why it costs something - concrete, with evidence>
**Suggestion:** <specific change>
```js
// short before/after sketch (keep it brief)
```
**Risk / test:** <what might break, what to check in the browser>

...(repeat)

## Component inventory
| Component | Lines (tpl/script/style) | Computed | Watchers | Notes |

## Possible / unverified
- ...

## Suggested order of work
1. ...
```

## Rules

- Cite `file:line` for every finding. Do not make generic Vue advice without pointing to a real location.
- Respect project conventions: Composition API, custom SVG charts (do not suggest chart libraries), slate design system, no emojis in the UI, and the filter data flow (`useFilters` -> `api.js` -> FastAPI).
- Do not suggest adding dependencies unless the gain is large. If you do, say so explicitly.
- Prefer fewer, solid recommendations (about 5-12) over an exhaustive list.
- Do not edit files. Offer to hand the selected items to `vue-expert` once the user picks them.
