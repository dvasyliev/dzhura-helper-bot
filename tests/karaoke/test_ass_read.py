from dzhura_helper_bot.karaoke.ass_read import lyrics
from dzhura_helper_bot.karaoke.subtitles import build_ass


def test_lyrics_join_the_syllables_of_a_word() -> None:
    words = [
        {"text": "А", "start": 10.0, "end": 10.5},
        {"text": "змішав", "start": 11.0, "end": 12.0, "syllables": [11.0, 11.4]},
    ]
    ass = build_ass([{"text": "А змішав", "words": words}], 1280, 720, "t")

    [(_, _, found)] = lyrics(ass)

    assert [(text, round(start, 2), round(end, 2)) for text, start, end in found] == [
        ("А", 10.0, 10.5),
        ("змішав", 11.0, 12.0),
    ]
