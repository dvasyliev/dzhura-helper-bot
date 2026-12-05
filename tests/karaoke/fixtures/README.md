# Karaoke test data

Every file is cut from a real song, holds no sound, and is named `NNN_<song>_<case>` with the next free number in its folder.

- `songs/`: a snapshot of 20–30 s of a song, holding what the models heard there. The `.json` holds the lyric lines and
  Whisper's words; the `.npz` holds the alignment model's odds and the voice's loudness. `test_songs.py` runs the whole
  line placement on them. Each mistake reported in a video gets one. Cut it with
  `uv run python -m dzhura_helper_bot.karaoke.snapshot "<song folder>" <start> <end> NNN_<song>_<case>`
  (`--singers` for a colour mistake).
- `steps/`: the input of one step, taken mid-pipeline, which a snapshot cannot hold. The file is in the format that step
  reads: `.json` for lines and words with times, `.txt` for a lyrics page. Its test calls only that step.

What each mistake was and which check catches it: [docs/karaoke-checks.md](../../../docs/karaoke-checks.md).

## Index

Each file once, without its extension: the song, the moment and what was broken. `test_fixtures.py` fails for a file
missing here.

### songs/

| File | What was broken |
| --- | --- |
| `001_ikona_outro` | ІКОНА 2:45–3:05: an unheard «У-у-у-у» took the place of «Просто знайомі»; the lines ran a slot early and «У» was lit over the words |
| `002_komety_z_zemli` | Комети 1:43: «З землі» sung as one «ззе-млі»; the unheard «з» was lit 1.7 s early |
| `003_komety_ko_me_ty` | Комети 1:27: «ко-ме-ти» sung in three parts fills until the next line, not until its last part (known, not fixed) |
| `004_ikona_echo` | ІКОНА 1:58–2:15: a soft echo in brackets «Яблуко (Яблуко)» pulled the lines early |
| `005_z_yakoho_poverkhu_neba_together` | З якого ти поверху неба 2:14–3:04: lines two singers sing together were in one singer's colour, not green |
| `006_ikona_backing` | ІКОНА 2:15–2:36: soft backing in brackets made «Просто знай» and «Вона ікона» 1.1 s late |
| `007_tekhno_zi_slozamy` | ТЕХНО 0:33: «Зі сльозами змішав», sung under a loud beat, was put 1.8 s late on the quiet after it |
| `008_teresa_intro_hums` | Teresa & Maria 0:00–0:17: the hums of two lines «У-у-у, у-у-у-у-у…» were nearly all on line 1; line 2 flew by in 1.3 s |
| `009_teresa_late_hum` | Teresa & Maria 0:34: «У-у-у-у-у», heard at 34.1, was lit 2.8 s late, for 0.9 s before «Давай, мала, палай» |
| `010_teresa_chorus_repeat` | Teresa & Maria 1:09: the second chorus, which Whisper did not hear, was lit 1.3 s early with «З нами мама» squeezed; the first chorus is right |
| `011_shovkovytsia_stretched_line` | ШОВКОВИЦЯ 1:18–1:46: «Рана» held 4 s, then «ніяк не загоїться» lit 3.8 s after both other models hear it; «Ой, йо-йо-йой» at 1:37 and 1:40 lit late |
| `012_tekhno_word_over_silence` | ТЕХНО 0:17: «Вона» lit over the silence before it is sung |
| `013_tekhno_late_end` | ТЕХНО 1:20: «танцював» held 1 s past where both other models end it |
| `014_shovkovytsia_late_hum` | ШОВКОВИЦЯ 0:08: the second «Ой, йо-йо-йой», which Whisper does not hear, lit 2 s after its voice begins |
| `015_shovkovytsia_unsung_tail` | ШОВКОВИЦЯ 2:20: sung «Ой, зацвіла шовковиця» and at once «не заспокоїться», the lyrics' «…на околицях» lit in 0.8 s |
| `016_shovkovytsia_held_oi` | ШОВКОВИЦЯ 0:00–0:43: each «Ой» of «Ой, йо-йо-йой» held 1.6–1.9 s on one note, lit in 0.6–0.8 s (0:06, 0:33, 0:39); the first «йо-йо-йой» 0.3 s late. Its `.npz` also has the voice's pitch |
| `017_shovkovytsia_outro_hums` | ШОВКОВИЦЯ 2:40–3:05: the last two «Ой, йо-йо-йой», which no model hears, lit in 1.25 s (3:00.8–3:02.0) while the voice sings them to 3:04.2 |
| `018_shovkovytsia_heard_hums` | ШОВКОВИЦЯ 0:26–0:50: Whisper hears both «Ой, йо-йо-йой», but «йо-йо-йой» lit to 0:35.6 and 0:41.1 while its notes are sung to 0:36.75 and 0:42.25. Its `.npz` also has the voice's pitch |
| `019_shovkovytsia_backing_hums` | ШОВКОВИЦЯ 1:24–1:40: the backing «Ой, йо-йо-йой» the ad-lib round lays from Whisper's words lit to 1:35.5 while it is sung to 1:36.25 |
| `020_teresa_singers_by_labels` | Teresa & Maria 0:20–0:56: verse 1 is alyona alyona's alone and the chorus from 0:51 is sung by both; the voice alone made the verse partly green and the chorus one colour. Its `voices` hold the Genius text with the `[Приспів: A & B]` headers |
| `021_shovkovytsia_together_chorus` | ШОВКОВИЦЯ 0:09–0:35: «Ой, що це коїться» is sung by both together (green); Genius has no text for it, so its `voices` hold the owner's `lyrics.txt` with `[Приспів: IVAN LIULENOV & DAMNITSKYI]` headers |
| `022_shovkovytsia_verse_one` | ШОВКОВИЦЯ 0:44–1:10: verse 1 is IVAN LIULENOV's alone (`[Куплет 1: IVAN LIULENOV]` in the owner's lyrics) |
| `023_shovkovytsia_verse_two` | ШОВКОВИЦЯ 1:40–2:10: the «Ой, йо-йо-йой» is IVAN LIULENOV's, verse 2 is DAMNITSKYI's alone |
| `024_onlifans_partly_timed_verse` | Онліфанс 0:08–0:32: LRCLIB times «А ти роками робиш всім лате» but not the two lines before it; aligned again by its LRC time it was pressed against the end of the line before and lit 0.6–0.8 s after both other models hear it |
| `025_tekhno_late_a` | ТЕХНО 0:00–0:22: «А» starting a line lit 0.4–0.5 s after it is sung (0:04, 0:10), the words of «А ми з хлопцями не знали що це» lit for a flash |
| `026_tekhno_held_end` | ТЕХНО 0:22–0:44: «змішав» held 28.78–30.69 with nothing lit, then lit for a flash |
| `027_shovkovytsia_chorus_bold_line` | ШОВКОВИЦЯ 0:08–0:34: the second half of the first chorus is sung by both (`<b>` lines in the owner's `lyrics.txt`); «Ой, зацвіла шовковиця на околицях» lacked the mark and was blue |
| `028_shovkovytsia_post_chorus_hums` | ШОВКОВИЦЯ 1:22–1:48: «Ой, йо-йо-йой (йо-йо-йой)» laid to where Whisper hears the next hum while «Ой, йо-йо-йой» stayed earlier; the overlap made the timing round drop every hum it laid. «Рана ніяк не загоїться» is lit 3 s late over the first hum |

### steps/

| File | What was broken |
| --- | --- |
| `001_ikona_crammed_end` | ІКОНА's ending: 5 lines with backing crammed into 0.7–0.9 s each |
| `002_ikona_crammed_backing` | ІКОНА: «Просто знайомі (Що ми просто знайомі)» spread by its backing, not its own words |
| `003_ikona_word_time_late` | ІКОНА: words both other marks put earlier than ours, for the `word-time` check |
| `004_smarahdove_ending` | Drevo – Смарагдове небо, its ending: words laid in the silence after the song |
| `005_komety_dialogue` | Комети on mychords: a spoken taxi dialogue before the song and lines after it that the recording lacks |
| `006_obiimy_mychords` | Обійми on mychords: repeat marks («x4», bare marks) read several ways |
| `007_tdme_mychords` | «Тихо тихо, стоп марафон» on mychords: chord labels and tabs left in the lyrics |
| `008_teresa_language` | Teresa & Maria 1:00: a loud English chorus made the Ukrainian song English, so no lyrics were found |
| `009_teresa_hallucination` | Teresa & Maria 1:27: Whisper's made-up «Дякую за перегляд!» and its hyphen-split «грі -о» became ad-lib lines |
| `010_teresa_early_line` | Teresa & Maria 0:30: «Але знай: в твоїй руці твоє власне щастя» squeezed in 2–3.7 s before it is sung |
