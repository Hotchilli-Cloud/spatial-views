---
name: check-ui
description: Open the page being built in a browser (Microsoft's Playwright MCP), screenshot it, and compare it with the View or spec it was built from, then report the differences as a short table. Reports only, never changes the spec or the code. Use for "check-ui <url> <view or spec>" or when asked whether the UI matches its design.
---

# check-ui

> If the spatial-views MCP tools are not available, stop and tell the user to enable the spatial-views MCP server (and to check the WSL form on Windows). Do not write your own MCP client or call the CLI directly.

`check-ui <url> <view or spec>`, for example `check-ui http://localhost:5173/settings "Settings screen"` or `check-ui http://localhost:3000 docs/specs/checkout.md`.

You need two things: the URL of the page being built, and the View or spec doc it was built from. If either is missing, ask for it.

## Start: the project and the browser
1. `list_projects`, then `use_project` with the project's name. If you can't tell which one is meant, stop and ask.
2. Check that the Playwright MCP tools are there (`browser_navigate`, `browser_resize`, `browser_take_screenshot`, `browser_snapshot`). If they are not, stop and tell the user to add Microsoft's Playwright MCP (`@playwright/mcp`) themselves, as the README shows under "Check the UI with Playwright MCP". Never install it yourself.

## Steps
1. **Read what it should be.** For a View: `list_views`, then `get_view` it, and `list_pins` for the specs pinned to it; read those too. For a spec doc: read the file. List every screen, section, module, label, button, field and state (empty, loading, error) it names, in the order it gives them.
2. **Open the page.** `browser_resize` to a desktop size (1440 by 900), then `browser_navigate` to the URL. If it doesn't load, stop and report that.
3. **Look at it.** `browser_take_screenshot` (full page) and note where it was saved. `browser_snapshot` for the page's text, headings, landmarks and controls.
4. **Light and dark.** If the app has both, switch with `browser_emulate_media` (`colorScheme: "dark"`) or the app's own theme toggle, and take a second screenshot and snapshot. Then switch back.
5. **Compare.** Check each item from step 1 against the snapshot and the screenshot:
   - Present: every screen, section, module, label and state the spec names is on the page.
   - Order: the layout follows the spec (top to bottom, left to right).
   - Text: headings, labels and button text match the spec's words.
   - Nothing extra: anything on the page the spec doesn't name.
   - Both themes: text readable and nothing missing in light and dark.
6. **Report.** A short table, one row per difference:

   | Expected (spec) | Seen on page | Where | Severity |
   |---|---|---|---|
   | "Save" button under the form | missing | Settings, Profile section | high |

   Severity: **high** (missing or wrong function), **medium** (wrong order, wrong text), **low** (spacing, colour, small extras). Then the screenshot paths, and one line saying what matched. If nothing differs, say so.

## Rules
- Report only. Never change the spec, the View or the code in this skill, and never fix what you find; a person decides what to do.
- Compare with what the spec says, not with what you think looks good.
- Say what you could not check (a state you could not reach, a page behind a login).
