# Karaoke checks

Every mistake found in a karaoke video once is checked automatically from then on. This table lists them: what the owner saw, the check that finds it, where it runs, what the bot does about it, and the song where it was first found.

A new row is added by the [karaoke-review skill](../.claude/skills/karaoke-review/SKILL.md): a mistake that can be measured gets a check in [verify.py](../src/dzhura_helper_bot/karaoke/verify.py) and a test from that song's data; one that only the eye sees goes into the storyboard review's list in [review.md](../src/features/karaoke/review.md).

Where a check runs: **words** (the aligned words and the subtitle file, before the render), **mix** (the music-only mix, `check_mix`, after it is made), **run** (the bot's run only, from the cut runs of `mix_backing`; the `verify` command does not report it), **video** (the rendered file), **storyboard** (Claude looks at the frames after the render).

| Symptom | Check | Runs on | Fix | First found |
| --- | --- | --- | --- | --- |
| «кольори плутаються» (colours mix up) | `colours` | storyboard | the clearest split of the voices, up to the credited singers; one-colour re-render, once | Небо нахилю |
| «текст довго зависає» | `hang` | words | none; listed under the video | Небо нахилю 0:05 |
| «фраза починається не в той момент» | `early` | words | none; listed under the video | Небо нахилю 0:11 |
| Singing with no line on screen | `no-text` | words | none; listed under the video; the spans of bracketed backing (hidden on purpose) are not counted | ІКОНА 0:00 |
| A word held over silence, past the singing | `silent-word` | words | none; listed under the video. Only a line's own words: its bracketed backing is hidden | ІКОНА 3:00 |
| A word placed where no one sings | `misplaced-word` | words | the crammed lines are spread over the voice | Смарагдове небо 2:52 |
| «рядок показано, коли голос уже скінчився» (a line shown after the voice has ended) | `after-voice` | words | none; listed under the video (one row per line; `misplaced-word` lists each of its words) | Måneskin Beggin' 3:30 |
| A line starts before the one before it ends | `overlap` | words | none; listed under the video | ІКОНА 3:00 |
| A line squeezed into a few seconds | `squeezed` | words | the crammed lines are spread over the voice | ІКОНА 3:00 |
| A line far from its time in the LRC | `lrc-drift` | words | none; listed under the video | ТЕХНО 0:33 |
| A line shown late, on the quiet after its singing: the model hears none of its words under a loud beat | `lrc-drift` | words | a re-aligned line still over 1 s off whose words the model did not hear goes on the voice after the line before it | ТЕХНО 0:33 |
| Lines around an echo «Яблуко (Яблуко)» slide early, up to a line on the voice of the one before | none: the stem is voiced all through and the song has no LRC; the `align` test from its data guards it | words | when the model hears the lines' own words better without the bracketed backing at their ends (an echo or any other), the song is aligned without it and the backing laid after its line | ІКОНА 2:00 |
| The backing in brackets «(Яблуко)», «(Думки про неї по колу)» shown on screen, or, with `BACKING_VOCALS` on, the echo muted in the music version | none: it is a rule, not a measurement; the `split_backing` and `gate_frames` tests from its data guard it, and `voice-in-line` still measures the shown words only | words, mix | `split_backing` moves the bracketed words out of the line into `backing` where lines are shown (hidden in both versions and the storyboard), while `aligned.json` and the fix rounds keep the full lines; the gate stays open over each group's own span where the stem is voiced, never over a shown word or within 0.075 s of one (the smoothing would leak into it), never cut as untexted | ІКОНА 1:58–2:15 |
| «слова почали запізнюватися» (words light up late) | `word-time` | words | none; listed under the video. Its first case, backing «Просто знай (Її голою. В голову)» the model does not hear pushing the next lines late, is fixed by the echo pass above and guarded by an `align` test. Its second, «Просто знайомі (Що ми просто знайомі)» at 3:04 moved late by the spreading, which laid the hidden backing of the lines before it in turn with the lead: `squeezed`, `misplaced-word` and `overlap` now judge a line by its own words (a line is squeezed only when it is with its backing counted too), and the spreading lays those words only; guarded by an `align` test. A shown word is flagged when a second aligner (`robinhad/wav2vec2-xls-r-300m-uk`) and Whisper's word times both put its start or end over 0.5 s off ours, on the same side; a mark missing or on the other side settles nothing, so vocalises and echoes stay quiet. The second model runs only when Whisper alone puts a word 0.45 s or more off ([agree.py](../src/dzhura_helper_bot/karaoke/agree.py)). Ukrainian songs only; marks cached in `marks.json` ([timing.py](../src/dzhura_helper_bot/karaoke/timing.py)) | ІКОНА 2:21, 3:04 |
| A word's fill on the video starts or ends away from its subtitle time | `fill` | video | none; listed under the video. Frames at 10 fps, 480 px wide, cropped to the lyric band: the share of the line's own fill colour (blue, or a second singer's from its `\1c` tag) in each word's glyphs must pass 10% and 90% within 0.5 s of when `\kf` should, counted only from when the word's line shows (the line before may have filled that spot) | ІКОНА 3:03; a second singer's colour: Перша дискотека, Онліфанс |
| A line much shorter than in the LRC | `short-line` | words | none; listed under the video | — |
| The countdown shows the wrong number of digits | `countdown` | words | none; listed under the video | — |
| A line after a long pause has no marker | `marker` | words | none; listed under the video | — |
| «голос під рядком» (the song's voice left under a line in the music-only mix; runs only when `BACKING_VOCALS` is on) | `voice-in-line` | mix | the `backing.py` gate cuts the voice under the lines | ІКОНА |
| The singer sings a verse that is not in the lyrics (runs only when `BACKING_VOCALS` is on) | `untexted-voice` | run | the lyrics choice picks the text that was heard; the cut run may be quiet bleed or an effect, not a missing verse (`voiced_frames` is looser than the loudness test of `no-text`) | — |
| On screen «Приспів», «Пр.:», «x4», «N.C» as a line, or a marker after a line («Я Адам x2.», «(x2)», «[x2]», «2 р.») | `lyrics-label` | words | `repeats.is_label` drops labels and `strip_end_mark` the markers from the lyrics; the check flags any line that is a label or ends with a marker | TDME, Обійми, Небо нахилю |
| HTML code on screen instead of a character: «Сліпий Мс кричить &quot;де ваші руки?&quot;» | `html-entity` | words | the pisni.in.ua client decodes the lyrics (the site escapes its quotes twice) | Перша дискотека 1:28 |
| Spoken lines from the lyrics site that the recording does not have (a dialogue before or after the song) crowd the first sung line | `squeezed` | words | `lyrics.drop_unheard_edges` drops the lines at the start and the end whose words Whisper mostly did not hear (below 0.5) | Комети 0:17 |
| The chorus repeats the singer sings have no line on screen: the chosen text writes them once | `no-text` | words | every site in `SITES` (`karaoke.py`) is asked and the text that covers the most of the transcript wins (`coverage` in `lyrics.py`), so repeats the transcript lacks cost a text nothing; on a tie the earlier site wins, pisni.in.ua and Genius first, as they write the repeats out | Комети 1:19, 2:03 |
| Picture and sound have different lengths | `length` | video | none; listed under the video | — |
| A count-in click falls on the song | `click` | video | none; listed under the video | — |
| «звук ±2 с» (sound off by about 2 s; this was a false alarm) | `sound-sync` | video | the search is narrowed to ±0.5 s | Ніжно, ТЕХНО, Залишим |
| No storyboard for a song with 100+ moments (ffmpeg: «Cannot allocate memory») | the storyboard's own frame count | storyboard | the frame pick is a balanced sum, under ffmpeg's expression depth of 100 | Перша дискотека, Онліфанс |
| Text cut off at the edge of the frame | `cut-off` | storyboard | none; listed under the video | — |
| Two lines or words drawn over each other | `overlap` (storyboard kind) | storyboard | none; listed under the video | — |
| A line on screen that is not sung | `extra-line` | storyboard | none; listed under the video | — |
| A sung line that is not on screen | `missing-line` | storyboard | none; listed under the video | — |
| The fill runs ahead of the voice | `fill-ahead` | storyboard | the word being sung (`singing` in expected.json) may look filled; a false alarm before that | Генгста 2:05, Ніжно 2:39 |
| The fill lags behind the voice | `fill-behind` | storyboard | none; listed under the video | — |
| Anything else that looks broken | `other` | storyboard | none; listed under the video | — |

Known: wordless singing that is not in the lyrics (ІКОНА's «у…» at 0:00 and 0:04, an ad-lib in Генгста at 0:40) shows as `no-text`; it is real but there is no text to show, so it stays listed under the video.
