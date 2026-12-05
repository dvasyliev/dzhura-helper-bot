from dzhura_helper_bot.karaoke.singer_labels import (
    by_labels,
    label_singers,
    line_sections,
    parse_sections,
    singer_notes,
)
from dzhura_helper_bot.karaoke.singers import TOGETHER

GENIUS = """[Текст пісні «Teresa & Maria»]
[Інтро: Jerry Heil]
У-у-у
[Приспів: ⁣alyona alyona & Jerry Heil]
З нами мама
Давай, мала, палай
[Куплет: ⁣alyona alyona]
Раз два
[Приспів]
Ой що це коїться"""


def line(text: str, start: float = 0.0) -> dict:
    words = [{"text": w, "start": start + i, "end": start + i + 0.5} for i, w in enumerate(text.split())]
    return {"text": text, "words": words}


def test_sections_carry_the_names_of_their_header() -> None:
    sections = parse_sections(GENIUS)
    assert [s.names for s in sections] == [["Jerry Heil"], ["alyona alyona", "Jerry Heil"], ["alyona alyona"], []]
    assert sections[1].lines == ["З нами мама", "Давай, мала, палай"]


def test_lines_before_any_header_form_a_section_without_names() -> None:
    [section] = parse_sections("Раз\nДва")
    assert section.names == [] and section.lines == ["Раз", "Два"]


def test_each_line_takes_the_section_of_the_matching_text() -> None:
    sections = parse_sections(GENIUS)
    ours = [line("У-у-у"), line("З нами мама"), line("Давай мала палай"), line("Раз два"), line("Ой що це коїться")]
    assert line_sections(ours, sections) == [0, 1, 1, 2, 3]


def test_a_line_the_site_does_not_have_is_in_no_section() -> None:
    sections = parse_sections(GENIUS)
    assert line_sections([line("Раз два"), line("Зовсім інше слово")], sections) == [2, None]


def test_singers_are_numbered_by_first_appearance_and_two_names_are_together() -> None:
    sections = parse_sections(GENIUS)
    found = label_singers([0, 1, 1, 2, 3, None], sections)
    assert found == [0, TOGETHER, TOGETHER, 1, None, None]


def test_the_same_name_in_another_spelling_is_one_singer() -> None:
    sections = parse_sections("[Куплет: Jerry Heil]\nРаз\n[Куплет: JERRY HEIL]\nДва\n[Куплет: YARMAK]\nТри")
    assert label_singers([0, 1, 2], sections) == [0, 0, 1]


def sections_of(*parts: tuple[str, list[str]]) -> list:
    return parse_sections("\n".join(f"[{head}]\n" + "\n".join(texts) for head, texts in parts))


def test_a_label_beats_the_voice() -> None:
    sections = sections_of(("Куплет: A", ["раз", "два"]), ("Куплет: B", ["три"]))
    ours = [line("раз"), line("два"), line("три")]
    singers = by_labels(ours, sections, voice=[1, 1, 0], sure=[0.5, 0.5, 0.5])
    assert singers.final == [0, 0, 1]
    assert singers.labels == [0, 0, 1]


def test_the_voice_fills_a_part_the_site_names_nobody_for_in_the_sites_numbers() -> None:
    sections = sections_of(
        ("Куплет: A", ["раз", "два"]), ("Куплет: B", ["три", "чотири"]), ("Приспів", ["п'ять", "шість"])
    )
    ours = [line(t) for t in ("раз", "два", "три", "чотири", "п'ять", "шість")]
    # the voice calls A «1» and B «0»; the site called A 0 and B 1
    singers = by_labels(ours, sections, voice=[1, 1, 0, 0, 0, 1], sure=[0.5] * 6)
    assert singers.final == [0, 0, 1, 1, 1, 0]


def test_an_unsure_voice_line_takes_the_colour_of_its_part() -> None:
    sections = sections_of(
        ("Куплет: A", ["раз", "два"]), ("Куплет: B", ["три", "чотири"]), ("Приспів", ["a", "b", "c", "d"])
    )
    ours = [line(t) for t in ("раз", "два", "три", "чотири", "a", "b", "c", "d")]
    voice = [0, 0, 1, 1, 1, 0, 1, 1]
    sure = [0.5, 0.5, 0.5, 0.5, 0.5, 0.01, 0.5, 0.5]
    assert by_labels(ours, sections, voice, sure).final[4:] == [1, 1, 1, 1]


def test_without_any_label_the_voice_stays() -> None:
    sections = sections_of(("Приспів", ["раз", "два"]))
    singers = by_labels([line("раз"), line("два")], sections, voice=[1, 0], sure=[0.5, 0.01])
    assert singers.final == [1, 0] and singers.labels == [None, None]


def test_a_note_tells_where_the_voice_and_the_site_disagree() -> None:
    notes = singer_notes(
        [line("раз", 10.0), line("два", 20.0), line("три", 30.0)],
        labels=[0, TOGETHER, None],
        voice=[1, 1, 0],
        pause=2.0,
    )
    assert [(n.check, n.at) for n in notes] == [("singer", 12.0), ("singer", 22.0)]
    assert "site" in notes[0].text and "voice" in notes[0].text


def test_bold_and_italic_lines_take_the_names_the_header_gives_those_marks() -> None:
    # ШОВКОВИЦЯ on Genius: bold lines are sung by both, italic ones by DAMNITSKYI alone, the rest by IVAN LIULENOV
    text = (
        "[Приспів: IVAN LIULENOV, <b>IVAN LIULENOV & DAMNITSKYI</b>, <i>DAMNITSKYI</i>]\n"
        "<b>Ой, що це коїться?</b>\n"
        "Ой, зацвіла шовковиця\n"
        "<i>Ой, ой, ой!</i>\n"
        "<b>Рана ніяк не загоїться</b>\n"
        "[Куплет: IVAN LIULENOV]\n"
        "<b>Переглядаю фото</b>"
    )
    sections = parse_sections(text)
    assert [(s.names, s.lines) for s in sections] == [
        (["IVAN LIULENOV", "DAMNITSKYI"], ["Ой, що це коїться?"]),
        (["IVAN LIULENOV"], ["Ой, зацвіла шовковиця"]),
        (["DAMNITSKYI"], ["Ой, ой, ой!"]),
        (["IVAN LIULENOV", "DAMNITSKYI"], ["Рана ніяк не загоїться"]),
        (["IVAN LIULENOV"], ["Переглядаю фото"]),  # a mark the header gives no names keeps the header's own
    ]
