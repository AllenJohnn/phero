# PHERO Verification Research Note — December 2026

**Date:** 2026-12-28  
**Tooling used:** Web search (`search_web`) and repository fixture/code inspection. Direct interactive access to authenticated ChatGPT, Claude, or Gemini production accounts is not available in this environment; claims that could not be verified directly against live production servers are marked **UNVERIFIED**.

---

## 1. ChatGPT Conversation Endpoints and Rollout

- **Two endpoint shapes in active use / transition:**
  - **Legacy tree endpoint:** `GET /backend-api/conversation/{id}` returns a node dictionary (`mapping`) with `parent`, `children`, and `message` fields plus a `current_node` leaf pointer defining the active branch.
  - **Paginated endpoint:** `GET /backend-api/conversations/{id}` (with query parameters such as `num_turns` and `include_has_versions`) returns flat `messages[]` slices alongside pagination metadata (`page_info`, `has_previous_page`, `start_cursor`, or renamed/URL cursor variants).
- **Flagged accounts still on the legacy endpoint:** Community reports indicate OpenAI rolls out internal web backend changes gradually, leaving some accounts or conversation types on the legacy mapping shape while others hit the paginated endpoint (**UNVERIFIED** exact rollout percentage in December 2026).
- **Implications for PHERO:** Supporting both shapes — and treating `/backend-api/conversation/{id}` as an independent cross-check when enabled — is justified because the two endpoints represent the same thread differently (tree vs paginated slices).

## 2. Reports of Paginated APIs Ending Early

- Third-party exporter issues (e.g., GitHub discussions around ChatGPT exporters and console scripts) report two recurring failure modes:
  1. **Cursor format drift:** Scripts expecting numeric offsets or fixed cursor field names stop after the first page when an endpoint returns alphanumeric/opaque cursors or renamed pagination keys (`page_info`, `start_cursor`, `previous_page_token`, `links.previous`).
  2. **Silent assumption of end-of-history:** Treating a missing `has_previous_page` boolean or absent cursor as "no older pages exist" causes premature `COMPLETE` status on truncated captures.
- **Implication for PHERO:** `hasPreviousPage` MUST be tri-state (`true` / explicit `false` / `undefined` = unknown). Absence of a cursor or pagination metadata must never coerce to `false`.

## 3. HTTP `413` (`conversation_length_exceeds_limit`) on Very Long Chats

- Web search confirms `413` and `conversation_length_exceeds_limit` appear on very long ChatGPT threads when payload/context thresholds are exceeded.
- Exact server-side byte/token thresholds that trigger `413` on `GET /backend-api/conversation/{id}` vs `POST` turn endpoints are undocumented (**UNVERIFIED**). Some reports specifically cite `413` blocking message submission; whether `GET /backend-api/conversation/{id}` returns `413` or `conversation_length_exceeds_limit` on specific accounts in December 2026 is **UNVERIFIED**, though handling both `404` and `413` gracefully during the optional legacy cross-check is cheap and safe.
- **Implication for PHERO:** If the legacy cross-check returns `404` or `413` (including `conversation_length_exceeds_limit`), treat it as **"cross-check unavailable"** rather than failing an otherwise strongly proven v2 capture, and record that status explicitly in the verification report.

## 4. Large-Response Sizes

- Long ChatGPT threads (1,000+ turns, heavy code blocks, or tool outputs) can yield multi-megabyte JSON responses. Users debugging slow/failing loads commonly reduce `num_turns` to fetch smaller chunks and avoid `500`/`429` responses.
- Exact maximum response sizes observed across live accounts are **UNVERIFIED**.
- **Implication for PHERO:** When parsing a legacy cross-check response, extract only the active-branch metadata (visible count, first/last id hashes, and length comparison) without retaining unnecessary duplicate copies of the full raw JSON payload in memory. Only materialize normalized messages from the legacy response if it is longer and needs to replace/merge the capture.

## 5. How Mature Exporters Verify Completeness

- Mature exporter patterns found in public discussions and community tools:
  1. **Walk the active branch from leaf to root** (`current_node` -> `parent`) rather than trusting flat array order, preventing inactive regenerated/edited branches from leaking in.
  2. **Cursor loops with explicit stop proofs:** Only stop pagination when an explicit end-of-list flag (`has_previous_page === false`) is observed; never treat missing flags or empty cursor fields as completion.
  3. **DOM as a lower bound only:** Because ChatGPT virtualizes long DOM lists, comparing against currently rendered turns can detect missing messages when `domVisibleTurns > capturedVisibleTurns`, while fewer rendered DOM turns does not prove truncation.
  4. **Official export as ground truth:** OpenAI's asynchronous data export (`Settings -> Data Controls -> Export Data`) bypasses frontend pagination and serves as the durable cross-check reference (though individual community threads occasionally note edge cases even there — **UNVERIFIED**).
- **Specific GitHub repo code-level audits:** **UNVERIFIED** (no direct repository scraping performed).

## 6. Confirmation of v0.5.2 Decisions

| Decision | Confirmed by research? |
| --- | --- |
| Tri-state `hasPreviousPage` (`true` / explicit `false` / `undefined`) | Yes — prevents silent early completion on missing/renamed pagination flags. |
| Strong head proof + `TAIL_IS_CURRENT` + non-vacuous `CHAIN_INTEGRITY` for `COMPLETE` | Yes — eliminates false-`COMPLETE` when parent metadata is missing. |
| Optional **Strict verification** legacy cross-check (`GET /backend-api/conversation/{id}`, default ON) | Yes — independently catches truncated v2 pagination; tolerates `404`/`413` as "not cross-checked". |
| DOM count treated as lower bound (`domVisibleTurns > captured` -> `PARTIAL` / `DOM_HAS_MORE`) | Yes — matches ChatGPT DOM virtualization behavior. |
| Consistent "Messages" = visible user+assistant turns; separate hidden/tool/system counts | Yes — ensures counts add up unambiguously in UI, report, and `.md` front matter. |

## Sources (accessed 2026-12-28 via `search_web`)
- Vertex AI Search results referencing GitHub exporter discussions on `/backend-api/conversations`, `num_turns`, `page_info`, `has_previous_page`, and alphanumeric cursor pagination (`github.com`).
- Reddit discussions on lowering `num_turns` and DOM virtualization limits (`reddit.com`).
- OpenAI / community articles on `413` / `conversation_length_exceeds_limit` and official data exports (`fast.io`, `ai-toolbox.co`, `ycombinator.com`).
