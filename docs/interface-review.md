# Still Notes interface review

The two daily tasks are getting a thought down and returning to a note. The design gives each a short path from Home. Most of the visual emphasis lives in navigation and feedback so the writing surface can stay quiet.

## What changed

| Where | Problem found in the Windows app | Change |
| --- | --- | --- |
| Home | The illustration nearly touched the capture box. Pinned notes, dated items and recent edits looked like one continuous list. | Separate the capture destination from the input. Give Recent the wider column and group Pinned and Coming up in a quieter panel. Stack the columns in a narrow workspace. Restore Home’s scroll position when returning from a note. |
| Notebook navigation | Deep indentation could squeeze the name out of a row. Opening the selected note again could reset the writing position. | Limit indentation to 32% of the row. The list has one Tab stop. Press F6 to go to the list and back, or Shift+F10 for the focused item’s options. The arrows move between visible notes, their parents and children. Reopening the selected note focuses the document and keeps the selection. |
| Tabs | Rebuilding every tab discarded focused controls. Narrow windows left only a few letters of the notebook name. | Keep existing tabs mounted, mark the selected one and enlarge close targets from 22 to 26 pixels. Use a compact notebook button with the full name in its accessible label and the path on hover. |
| Reading and writing | The pin and menu controls lost their gap in compact windows. Switching modes replayed an animation on the whole page. | Keep at least 6 pixels between note actions. Group related formatting controls and distinguish quotes, checklists and nested lists. Only the body moves when changing modes. |
| Search and menus | An asynchronous search close could steal focus back from the selected match. File actions and deletion were adjacent. | Keep search focus on an accepted result, restore the opener on Escape, group matching lines under their note and separate deletion from routine actions. |
| Settings and help | A tall single column obscured options. The icon picker offered the same paper symbol twice. | Put appearance and updates side by side. Group all 17 keyboard commands by task. Label the icon buttons, support arrow navigation and use one default paper icon. |
| Update feedback | The progress ring hid the percentage. A late status response could replace a completed download with an older progress value. | Display the percentage beside the ring and ignore a snapshot superseded by a host event. The update test delays the response until a local download completes. |

## Design references and decisions

Nintendo separates the [Switch 2 HOME Menu](https://www.nintendo.com/en-gb/Support/Nintendo-Switch-2/Nintendo-Switch-2-HOME-Menu-Overview-2879084.html) from [options for the selected title](https://www.nintendo.com/en-gb/Support/Troubleshooting/How-to-Access-a-Software-s-Options-Menu-on-Nintendo-Switch-2-2909825.html). In Still Notes, Home remains reachable from the tab strip and Alt+Home. Less common actions stay attached to the note they affect.

The [Universidad Autónoma Metropolitana analysis of Super Smash Bros. Ultimate, page 5](https://espaciodisenoojs.xoc.uam.mx/index.php/espaciodiseno/article/download/2201/2184/#page=5) describes prominent primary choices, clearly grouped secondary commands and fast transitions. This informed the emphasis on writing and returning to a note, plus the directional marks when moving between tabs and matches. [Nielsen Norman Group’s guidance on proximity](https://www.nngroup.com/articles/gestalt-proximity/) informed the larger gaps between unrelated controls and the smaller gaps within groups.

[Microsoft Fluent motion guidance](https://fluent2.microsoft.design/motion) relates timing to travel and object size. Note navigation takes 170 ms. Switching between Write and Read takes 190 ms, and the title moves into place over 220 ms when the sidebar changes width. Both transitions measure their starting position to avoid a jump on the first frame. A new action can interrupt an entrance. The landscape has a brief day or night reveal with no idle loop. The sidebar changes column width once per toggle so text reflows once. New entrances animate transform and opacity following [web.dev’s animation guidance](https://web.dev/articles/animations-guide).

The list uses the directional conventions in the [WAI tree view keyboard guide](https://www.w3.org/WAI/ARIA/apg/patterns/treeview/). The [W3C guidance on interaction motion](https://www.w3.org/WAI/WCAG22/Understanding/animation-from-interactions.html) informed the reduced-motion path. Focus, selection and status remain visible without movement.

## Verification

The review used the Windows app with WebView2, temporary notebooks and a local update feed. The window sweep covered ten sizes from 680 × 480 to 1600 × 930 with the sidebar expanded and hidden. The selected containers fit horizontally at all ten sizes. At minimum size, the default Settings view with update preferences and the keyboard reference each fit without scrolling. Longer status or error messages can still scroll.

The contrast check sampled recent-note descriptions, timestamps, the capture placeholder, settings hints, the active palette and the New note button. It covered the Slate seed in eight palette styles in light and dark mode. All 96 resting-state samples met the [4.5 to 1 target for normal text](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html). The lowest was 4.53 to 1. This sample excludes custom Windows accent colors, intermediate animation frames and disabled controls.

Automated checks cover a seven-folder path, long names, keyboard focus, retained selection, tab identity, reduced motion, compact controls, shortcut visibility and stale update responses. These results describe measured behavior. They do not establish a multiplier for subjective quality or replace usability testing with writers.
