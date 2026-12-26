# darkest-dungeon-planner

An unofficial weekly planner for Darkest Dungeon 1. When you are back in town it reads your save and
suggests who to recruit, what to do in town, which mission to take, the lineup, skills and trinkets.

Code reads the facts and enforces the rules; an AI model only makes the judgment calls.
Built on the OpenWorker Harness SDK. Game and save folders are only ever read, never written to.

## Why I made this

Darkest Dungeon is a fun game, but it can be hard to keep track of all the characters and plan each venture.
So I made this.

![The weekly plan: mission, party, recruits and what to do in town](docs/weekly-plan.webp)

- It only reads your save and never changes it
- It's free and open source, but you need your own AI API key. Plans have cost me about 3 to 9 cents each
- Your roster and hero names are sent to the AI provider you choose
- Windows and Mac, Steam only, and setup takes a few steps

![Ask: questions about your own roster, answered from your save](docs/ask.png)

**Know the game well? Help make it a better advisor.** It needs better instructions, better strategy notes and
a better page, and much of that takes no coding. See [Change how it plays](#change-how-it-plays).

## How it works

This is an AI harness for Darkest Dungeon 1, built on the OpenWorker Harness SDK. It reads your save, gives an AI
model the real facts and tools to look things up, then checks the model's plan against the game's rules. If a plan
breaks a rule, the model has to fix it.

## Change how it plays

You don't need to code to make this planner better. Most of its strategy is plain text, so just suggest edits:

| File | What it decides |
| --- | --- |
| [dd_tips.md](https://github.com/sungyeonu/darkest-dungeon-planner/blob/main/dd_tips.md) | General strategy |
| [skill-sets.json](https://github.com/sungyeonu/darkest-dungeon-planner/blob/main/data/skill-sets.json) | Best skills for each class |
| [user-tables.json](https://github.com/sungyeonu/darkest-dungeon-planner/blob/main/data/user-tables.json) | Which quirks are good or bad |
| [agent.mjs](https://github.com/sungyeonu/darkest-dungeon-planner/blob/main/src/agent.mjs#L14) | How the AI makes decisions (the plain English part near the top) |
| [rules.mjs](https://github.com/sungyeonu/darkest-dungeon-planner/blob/main/src/rules.mjs) | Hard rules a plan can't break (this one is code) |

To try an edit yourself, restart the app and make a new plan.

Ideas for the page are welcome too: tell me what you would hide or show. To suggest anything,
[open an issue](https://github.com/sungyeonu/darkest-dungeon-planner/issues) or send a pull request.

## Technologies used

- **Frontend:** HTML, CSS and JavaScript, with no framework
- **Backend:** Node.js, running only on your computer
- **AI agent:** OpenWorker Harness SDK
- **AI model:** OpenAI API (Anthropic or a local model can be set up instead)
- **Built with:** Claude Code

## Setup

You need Windows or macOS, the Steam version of the game, [Node.js](https://nodejs.org) 22.9 or later, and an
API key (OpenAI or Anthropic) or a local model.

1. Download this repository and run `npm install` in its folder.
2. Copy `.env.example` to `.env` and fill in one provider. Never share or commit `.env`.
3. Double-click `Darkest Helper.cmd` on Windows or `Darkest Helper.command` on Mac.

Saves are found automatically; with several Steam accounts, the one that played last is used. If Steam or
the game is somewhere else, set the folders at the bottom of `.env`.

**Cost and privacy:** the model runs only when you click Plan next expedition or Ask. With a $2/$10 per million token model
a plan has cost roughly 3 to 9 cents. Your roster, hero names and notes are sent to the provider you chose.
Plans and history stay in `state/` on your computer.

## Each week, once you are back in town

Double-click `Darkest Helper.cmd` on Windows or `Darkest Helper.command` on Mac (or run `npm run web`). The
page opens at http://localhost:4747 and works only on this computer. Keep the terminal window open while you
use it; close it to stop.

Prefer text? `npm run week` prints the same plan in the terminal.

Other commands:

| Command | What it does | Needs a model |
| --- | --- | --- |
| `npm run facts` | Decoded roster, recruits, quests, affordable upgrades | no |
| `npm run tracker` | Refresh `state/tracker.csv` and `tracker.json` | no |
| `npm run dd -- positive` | Who should get a random positive quirk | no |
| `npm run dd -- set Dismas tier=Main "quirk:Known Cheat=Problem"` | Save your own decision; it always wins | no |
| `npm run dd -- check plan.json` | Validate and render a plan file | no |
| `npm run ask -- "Which four skills for Dismas?"` | Ask about skills, quirks or a recommendation | yes |
| `npm run snapshot` | Re-pin game data after a game update, then run `npm test` | no |

Add `--profile profile_0` (after `--`) to use a profile other than the most recent one.

## How it fits together

- `src/dson.mjs`, `saves.mjs`: save decoder; copies files to a temp folder and reads the copies
- `src/gamedata.mjs`: effects, names, costs, skills and events from the game's files
- `src/world.mjs`: facts (levels, availability, quirk ratings, prices, warnings)
- `src/rules.mjs`: every hard rule; a plan that breaks one goes back to the model, up to 4 attempts
- `src/render.mjs`, `tracker.mjs`: the weekly text and the roster sheet
- `src/web.mjs`, `view.mjs`, `icons.mjs`, `web/`: the local page. Icons are read from the installed game, never copied
- `src/agent.mjs`, `tools.mjs`: OpenWorker agent. Its two write tools ask you first and only reach `state/`
- `data/user-tables.json`: quirk ratings and class positions. Edit to taste
- `data/skill-sets.json`: the standard skills per class and rank. Edit to taste

## Not in this repository

- Game data and art: read from your own installed copy. `npm run snapshot` saves the data to
  `data/gamedata.*.json`, which is optional and git-ignored.
- `state/`, `.env` and `test/fixtures/` (copies of real saves). Without the save copies, `npm test` runs only the
  tests that do not need them.

`state/meta.json` holds tiers and notes, `state/overrides.json` your own overrides,
`state/decisions.jsonl` the decision log.

## Contributing

Ideas, bad-advice reports and pull requests are all welcome:

- **Better at the game:** improve the advisor's instructions and rules
- **Better resources:** improve the strategy notes, skill sets and quirk ratings
- **Better page:** improve the layout and looks. I have tried multiple ways, and still am not sure how to list quirks... 

[CONTRIBUTING.md](CONTRIBUTING.md) shows which file to edit for each. Did it give you bad advice?
[Open an issue](https://github.com/sungyeonu/darkest-dungeon-planner/issues) with a screenshot and what you would do instead.

## License

MIT, see `LICENSE`. It covers this project's code only. Darkest Dungeon, including the art in the screenshots, belongs to Red Hook Studios; this is a fan
project, not affiliated with or endorsed by them.
