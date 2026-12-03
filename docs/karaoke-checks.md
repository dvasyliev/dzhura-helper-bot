# Karaoke checks

Every mistake found in a karaoke video once is checked automatically from then on. This table lists them: what the owner saw, the check that finds it, where it runs, what the bot does about it, and the song where it was first found.

A new row is added by the [karaoke-review skill](../.claude/skills/karaoke-review/SKILL.md): a mistake that can be measured gets a check in [verify.py](../src/dzhura_helper_bot/karaoke/verify.py) and a test from that song's data; one that only the eye sees goes into the storyboard review's list in [review.md](../src/features/karaoke/review.md).

Where a check runs: **words** (the aligned words and the subtitle file, before the render), **video** (the rendered file), **storyboard** (Claude looks at the frames after the render).

| Symptom | Check | Runs on | Fix | First found |
| --- | --- | --- | --- | --- |
| «кольори плутаються» (colours mix up) | `colours` | storyboard | one-colour re-render, once | Небо нахилю |
| «текст довго зависає» | `hang` | words | none; listed under the video | Небо нахилю 0:05 |
| «фраза починається не в той момент» | `early` | words | none; listed under the video | Небо нахилю 0:11 |
| Singing with no line on screen | `no-text` | words | none; listed under the video | — |
| A word held over silence, past the singing | `silent-word` | words | none; listed under the video | ІКОНА 3:00 |
| A word placed where no one sings | `misplaced-word` | words | the crammed lines are spread over the voice | Смарагдове небо 2:52 |
| A line starts before the one before it ends | `overlap` | words | none; listed under the video | ІКОНА 3:00 |
| A line squeezed into a few seconds | `squeezed` | words | the crammed lines are spread over the voice | ІКОНА 3:00 |
| A line far from its time in the LRC | `lrc-drift` | words | none; listed under the video | — |
| A line much shorter than in the LRC | `short-line` | words | none; listed under the video | — |
| The countdown shows the wrong number of digits | `countdown` | words | none; listed under the video | — |
| A line after a long pause has no marker | `marker` | words | none; listed under the video | — |
| Picture and sound have different lengths | `length` | video | none; listed under the video | — |
| A count-in click falls on the song | `click` | video | none; listed under the video | — |
| «звук ±2 с» (sound off by about 2 s; this was a false alarm) | `sound-sync` | video | the search is narrowed to ±0.5 s | Ніжно, ТЕХНО, Залишим |
| Text cut off at the edge of the frame | `cut-off` | storyboard | none; listed under the video | — |
| Two lines or words drawn over each other | `overlap` (storyboard kind) | storyboard | none; listed under the video | — |
| A line on screen that is not sung | `extra-line` | storyboard | none; listed under the video | — |
| A sung line that is not on screen | `missing-line` | storyboard | none; listed under the video | — |
| The fill runs ahead of the voice | `fill-ahead` | storyboard | none; listed under the video | — |
| The fill lags behind the voice | `fill-behind` | storyboard | none; listed under the video | — |
| Anything else that looks broken | `other` | storyboard | none; listed under the video | — |
