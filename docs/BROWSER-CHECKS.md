# Checking Safari and Firefox by hand

Phases 3 and 4 were checked in Chrome only. This list is for a person checking Safari and Firefox, on a computer and on a phone. Tick each item in both browsers, and note anything that looks or works differently from Chrome.

Start each site with `node src/cli/main.ts dev <folder>` from the project folder (Node 26), then open http://localhost:4180. Copy a test site to a folder of your own before changing its `plainnib.json`. The math, diagram and hover sites need `npm install` in `test/extras` first.

## Layouts (`test/fixtures/frames`)

Set `"frame"` to each of `"docs"`, `"notebook"`, `"spacious"`, `"glass"` and `"flux"`, then to `{ "name": "notebook", "tabs": "header" }`. For each one, at a phone's width and at a computer's, in light and dark:

- [ ] The sidebar, header, page and table of contents sit where they do in Chrome, and nothing overlaps or runs off the side.
- [ ] The menu opens and closes, and Escape closes it. In flux, the menu button in the floating bar opens the sidebar above the bar.
- [ ] With JavaScript turned off, every page can still be read and every sidebar link can be reached.
- [ ] Notebook with header tabs: the tabs sit under the header, and the current one is marked.
- [ ] Glass: the blurred panels can be read over the page behind them.

## A site's own components (`test/fixtures/own-components`)

- [ ] Each component on the pages looks as it does in Chrome, with its own stylesheet applied.

## The graph of pages (`site`, the Components guide, "A graph of the pages")

- [ ] The graph draws, and each dot's label is readable in light and dark.
- [ ] Dragging moves it, the wheel or a pinch zooms it, and a double-click puts it back.
- [ ] Pointing at a dot, or reaching it with Tab, lights up its links and shows its title and description.
- [ ] Clicking a dot opens its page.
- [ ] "Pages and their links" opens the list under the graph.

## Left unchecked from phase 3

- [ ] Hover info (`test/extras/sites/hover`): pointing at a name, or reaching it with Tab, shows its popup beside it, and the popup stays on screen near the edges. In the browser's console, `CSS.supports('anchor-name: --a') && CSS.supports('anchor-scope: --a')` says which way the browser draws it: `true` uses anchor positioning, `false` the fallback. Note which one each browser uses.
- [ ] Search in Vietnamese and Japanese (`test/fixtures/i18n-dot`): a word with accents finds its pages with or without the accents, and a Japanese word finds its pages.
- [ ] The language menu (`test/fixtures/i18n-dot`) opens, lists each language, and moves to the same page in the chosen one.
- [ ] Math (`test/extras/sites/math`): formulas are drawn, not shown as code, in both languages.
- [ ] Diagrams (`test/extras/sites/mermaid`): diagrams are drawn, and follow the light and dark switch.
