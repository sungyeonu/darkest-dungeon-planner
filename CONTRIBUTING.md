# Contributing

Help is welcome, and you don't need to write code. If you know Darkest Dungeon well, your judgment is the
most useful thing you can bring.

## Where help matters most

**Make it better at the game**
- `src/agent.mjs`: the advisor's instructions (the `INSTRUCTIONS` text near the top)
- `src/rules.mjs`: hard rules a plan must never break. If a rule can be checked by code, it belongs here
  rather than in the instructions

**Give it better resources**
- `dd_tips.md`: strategy notes the advisor reads every time. Keep them short, in your own words, and link
  your source
- `data/skill-sets.json`: the standard skills per class and rank
- `data/user-tables.json`: quirk ratings and class positions

**Improve the page**
- `web/app.js`, `web/style.css`, `web/index.html`: layout and looks. Refresh the page to see changes
- `src/view.mjs`: what the page is given to show. Restart the app after changing anything in `src/`

## Report bad advice

Open an issue and tell us:
1. What it suggested (a screenshot is perfect)
2. What you would do instead, and why
3. The model you used

Never post your `.env` file or API key.

## Send a change

1. Fork the repository and follow the setup steps in the [README](README.md).
2. Make one change at a time.
3. Run `npm test`. Without the private save files only some tests run, and that is fine: say so in the pull request.
4. If you changed instructions or tips, show a plan from before and after. Making a plan uses your own API credit.
5. Open a pull request saying what is better now.

For a big change, open an issue first so we can agree on the idea.

## Two things that must stay true

- The app only ever reads game and save folders. It never writes to them.
- No saves, API keys or extracted game files in the repository.
