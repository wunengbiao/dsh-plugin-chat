# Changelog

## 0.1.1 — 2026-12-07

- The 来源 drawer lists what the answer cites, not everything the ledger registered: the tab count and the panel now come from the numbers rendered in the transcript, so a citation and a row always match.
- Citation numbers are registered by the Host as soon as a web tool returns a source (`tool/result` → `meta.sources`), one number per URL. An answer that cites a search result can no longer point at a number the ledger never received — the case that left `[4]` grey, unclickable and missing from the drawer.
- The per-step runtime context now lists the registered numbers (`- [12] title`) and tells the model to cite only those, so numbering no longer depends on the model remembering to call `citation_index` first.
- `citation_index` re-registering an existing URL reuses its original number instead of minting a second one for the same article.
- Opening the 来源 drawer no longer claims "这次回答还没有引用任何来源" while the ledger request is still in flight: it shows 读取中, and a failed request offers 重试.
- A finished turn expires the ledger fetch throttle, so a fresh answer's sources appear without another DOM change or a reload.
- Every pass of the citation pipeline is isolated: one malformed block can no longer abort the rest and leave the answer without chips, the button without a count and the drawer empty.
- Chips are linked in every rendering of an answer (the step summary repeats the text), and the model's own thinking block is excluded — it discusses numbering and used to sprout grey dead badges.
- Chips stay linked while a body streams: the bare-citation rewrite waits for the body to settle, which also removes the `removeChild` crash a streaming re-render could hit.
## 0.1.0 — 2026-11-25

First release.

- A two-state 对话 / 写代码 switch on the sidebar collapse control's row (frame-level overlay anchored to the measured control on desktop; the header's leading cell in the browser shell). Hidden on a collapsed rail.
- The `chat` Agent preset: persona, `web_search` / `web_fetch`, `ask_user_question`, compaction — no filesystem, shell, editing, subagent or workflow tool.
- A tool mask on every chat Agent that keeps only the three conversational tools, covering deployment-wide registrations such as MCP servers.
- A provisioned chat Workspace (`~/DSH-Chat`, name 对话) so a chat never asks for a directory.
- A mode-scoped sidebar: chat mode lists only conversations (no workspace rows, flush-left rows, section header renamed to 对话 with a new-chat button), code mode hides the chat Workspace and its Sessions.
- A Settings section that edits the chat system prompt (`$DSH_HOME/dsh-plugin-chat.json`, applied from the next message without a restart).
- The chat-mode row label («对话») now keeps the host label's own box and line metrics, so it lines up with the row buttons exactly like «工作区» does in code mode.
- The 来源 button is only inserted into the conversation's own view-tab row; a bare `[class*="tabs"]` also matched the settings page tab strip and put a stray label there.
- The prompt now forbids every shape of a model-written source list (bold line, heading, `---` + heading, bullet or footnote list) and explains that the plugin renders it, closing the loophole that let answers append one.
- The chat prompt no longer tells the model to prefer inline markdown links over numbers (that line made answers carry zero citations), and a trailing link list is now harvested into the sources drawer instead of staying in the reply.
- Chat mode keeps its session group expanded (the hidden workspace row is re-expanded whenever the host collapses it) and nudges a re-measure when the sidebar opens, so the list no longer shows a short preview until a row is clicked.
- The sources drawer and the 来源 count now include the citations the transcript resolved from search results, not only the ledger, so an answer with working citations no longer reports "0 条".
- The chat sidebar keeps the host's own add-workspace icon (the masked speech-bubble glyph is gone), so chat mode and code mode show the same icon; only its label changes.
- Citations render on open again: the bare-citation pass no longer requires a model-written source list (which the model stopped producing), so chips appear without touching the sources drawer.
- The badge is drawn as an inline SVG circle (viewBox 18, circle r=9, text number), so no stylesheet can turn it into a rounded square or an ellipse.
- Chip geometry, colours and the number itself are now written inline (real text, not a generated pseudo-element), so a window still holding an old stylesheet cannot stretch the badge into an ellipse.
- Citation chips are a fixed 18x18 box with no padding, so they are perfect circles (the auto-width plus padding box had stretched them into ellipses for some digits).
- Inline citation chips are inverted against the page (dark on light, light on dark), 18px and perfectly round.
- The 来源 label no longer changes at all on hover, focus or while the drawer is open: every state is pinned to the tertiary label colour with no surface.
- The 来源 label is text only (no border, fill or focus ring) and copies a real tab's computed box metrics at runtime, so its baseline matches the tabs exactly.
- The 来源 button now lives inside the host tab row (inserted before its trailing view buttons), so its spacing and baseline come from the host layout instead of hand-computed overlay offsets; its stylesheet is injected once into head so it keeps the tab-like look while the drawer is closed.
- The 来源 button sits right after the tab group (after 统计 and the overflow "…") instead of at the row's far right.
- The 来源 button now uses the host tab row's own typography (13px/500, tertiary colour, no border, soft hover surface) with the count as a muted number, so it reads as part of the row; the count refreshes when the conversation changes.
- The 来源 button and its drawer are exempt from the Electron drag region (clicks were swallowed) and the panel is scoped to the conversation it was opened for, so a new conversation no longer inherits the previous count.
- The 来源 button now renders only in chat mode, stays a single-line pill (anchored by right inset and nowrap instead of being squeezed against the viewport edge), and its drawer sits above host chrome.
- The source list moved out of the answer into a right-hand drawer opened from a "来源 N" button beside the conversation tabs, and inline citation chips now carry the real link (they were unclickable when the model wrote no list).
- The source section is hidden until the answer actually finishes (turn/end plus settled text) and is then drawn once, sorted by number at the end of the reply.
- The generated source section is re-anchored to the end while an answer is still streaming, so it no longer ends up in the middle of the reply.
- The generated source section no longer depends on the model registering numbers: when the citation ledger has no entry it falls back to that turn's own search results, so the block is always present and always in the fixed format.
- The generated source section is attached to the LAST step of an answer (the host renders an answer as several step blocks), so it no longer lands in the middle of the reply.
- The source section is now generated by the plugin at the end of every citing answer (from the `citation_index` ledger), and any section the model writes is hidden; both prompts forbid writing one.
- A source entry without a usable favicon shows a blue globe instead of blank space, and favicons load eagerly so off-screen lists still resolve.
- Source entries render as "number. site icon title": the ordinal is written out to match the citation number, the site favicon is loaded (hidden when missing), and the title is the link; the bare URL is gone.
- Source entries render as a badge plus a clickable title now: the bare URL and its globe icon are dropped, and the title itself links to the source.
- Source lists written as `[2] Title — https://…` (a linked bare URL, marker not adjacent) and as bullet lists now resolve too: when no adjacent marker exists, the nearest earlier marker in the same block numbers the link and the text before the URL becomes its title.
- The `citation_index` tool gained a `list` action that returns a ready-to-paste `- [n] title — url` block, and the client breaks a source run onto separate lines when markdown collapsed it into one paragraph.
- Citation rendering now also understands the paragraph form `[1] [title](url)` (not just ordered lists), and a transcript that mounts without DOM mutations still gets its chips.
- Chat mode ships a scoped `citation_index` tool that reserves the next citation numbers per conversation (persisted to `dsh-plugin-chat-citations.json`), and the per-step context repeats the next number.
- Citation numbering is now injected as a per-step runtime context (`chat-mode:citations`): the plugin scans the session for the highest citation number used so far and tells the model to continue from there, like the built-in time-context injection.
- Citation numbering across turns is driven by the model now: the system prompt requires one continuous numbering per conversation, and the renderer resolves each number against the list whose own start number contains it (no silent renumbering, so a virtualized transcript cannot reset it).
- Two-digit citation chips no longer wrap onto two lines inside the circle: the chip is a min-width 16px pill with nowrap, so it widens instead.
- Two-digit citation chips no longer collide with the preceding character: superscript-style citation links (label `12` rather than `[12]`) are stamped too, and the chip wins over the host's inline styles with a bordered 16px circle that stays visible on a white surface.
- Citation numbers continue across turns of one conversation (each turn's list is shifted with <ol start>), and an answer that cites an earlier turn's search now resolves against that turn's list instead of failing to render.
- Citations render even when the answer streams them before the source list exists (nodes are no longer marked processed too early), and chips are 16px with 3px gaps plus auto-shrunk digits so adjacent or multi-digit citations cannot collide.
- Citations the model wrote as bare `[n]` are repaired into chips using the answer's own numbered source list (code blocks, links and list-less text are untouched).
- Chat mode now expands the workspace list (the host caps it behind an "expand the rest" button, so only five conversations were visible).
- The switch has no filled container any more (a fixed surface read as a mismatched dark box on the sidebar row); only the active segment carries the host's sidebar-active surface.
- The switch moved to the right end of the sidebar section header row, beside the search / view-options / new-chat buttons (the row is host-private, so it is drawn as a frame-level overlay anchored to the measured row, with the three buttons pressed left by 70px).
- Fix: the switch stayed hidden after reopening the app until the sidebar was toggled — a mounted instance could miss the first geometry publish (unchanged-value publishes do not notify) and stay on its initial snapshot; instances now adopt the current snapshot after subscribing. Hiding also requires a confirmed desktop rail now, and the geometry re-measures whenever the strip appears or changes width.
- Fix: the plugin could look inactive right after the app opened — the client no longer hard-depends on late services, a not-ready Host answer is retried instead of cached, an unresolved workspace no longer blanks the sidebar, and the sidebar strip is watched for late mounts.
- Fix: the switch could stay hidden right after opening the window (a pre-layout measurement was read as a collapsed rail) and only appeared after collapsing/expanding. Measurement now ignores un-laid-out rects and re-measures for ~3s after mount.
- Citation hover card: hovering a chip shows the cited source — site, title, snippet and URL — read from the session's own `web_search` results, with the answer's source-list title as the fallback for fetched pages.
- Citation chips: a `[[n]](url)` citation renders as a small raised circular index badge (subtle background, no link glyph) and still opens the source; the DOM layer re-stamps streamed answers.
- Bracketed link citations: the default prompt asks for `[[n]](url)` markers plus a 来源 section, so answers render clickable `[1]` citations instead of dead brackets.
- Composer cleanup in chat mode: sandbox preset, third-party mode selector, and the new-session workspace/preset pickers are hidden.
