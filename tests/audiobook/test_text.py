import hashlib
import json
import os
import tempfile
from pathlib import Path

import pytest

from dzhura_helper_bot.audiobook.uk.abbreviations import expand_abbreviations
from dzhura_helper_bot.audiobook.uk import prepare
from dzhura_helper_bot.audiobook.uk import stress_index as index_builder
from dzhura_helper_bot.audiobook.uk.prepare import apply_dictionary, load_dictionary, prepare_text
from dzhura_helper_bot.audiobook.sentences import MAX_SENTENCE_CHARS, pack, split_sentences
from dzhura_helper_bot.audiobook.voice import keep_text, save


def test_split_sentences() -> None:
    assert split_sentences("Перше речення. Друге!  Третє?") == ["Перше речення.", "Друге!", "Третє?"]
    assert split_sentences(" – … ") == [], "pieces with no letters are dropped"
    assert split_sentences("Д. Г. Ґленарван сказав. Ну… гаразд! А що, п. Іванов?") == [
        "Д. Г. Ґленарван сказав.",
        "Ну…",
        "гаразд!",
        "А що, п. Іванов?",
    ]
    assert split_sentences("Прийшов п. Іванов. Він сів.") == ["Прийшов п. Іванов.", "Він сів."]
    assert split_sentences("Це був я. Ти ні.") == ["Це був я.", "Ти ні."], "a lowercase letter is a word"
    assert split_sentences("Він любив рис. Потім пішов.") == ["Він любив рис.", "Потім пішов."]
    assert split_sentences("Дивись рис. нижче. Далі.") == ["Дивись рис. нижче.", "Далі."]
    assert split_sentences("J. R. R. Tolkien wrote it. Fine.") == ["J. R. R. Tolkien wrote it.", "Fine."]

    long = ", ".join(["слово " * 10] * 10)
    pieces = split_sentences(long)
    assert all(len(p) <= MAX_SENTENCE_CHARS for p in pieces), [len(p) for p in pieces]
    assert " ".join(pieces).split() == long.split(), "no words lost"


def test_pack() -> None:
    assert pack(["аа.", "бб.", "вв."], 7) == ["аа. бб.", "вв."]
    assert pack(["задовге речення"], 5) == ["задовге речення"], "a piece longer than the limit stays whole"


def test_keep_text() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        path = os.path.join(tmp, "001 Chapter.txt")
        assert keep_text("In 1864 he paid $5.", path, "") == path
        assert open(path, encoding="utf-8").read() == "In 1864 he paid $5.", "saved as written"
        keep_text("Other text.", path, "")
        assert open(path, encoding="utf-8").read() == "In 1864 he paid $5.", "an edited file is kept"


def test_abbreviations() -> None:
    abbreviations = {
        "26 липня 1864 р. вони": "26 липня 1864 року вони",
        "у 1864 р. вони": "у 1864 році вони",
        "на початку XIX ст.": "на початку дев'ятнадцятого століття",
        "у XIX ст.": "у дев'ятнадцятому столітті",
        "у ХІХ ст.": "у дев'ятнадцятому столітті",
        "21 км, 3 км і 5 км": "21 кілометр, 3 кілометри і 5 кілометрів",
        "12 % і 2%": "12 відсотків і 2 відсотки",
        "£5 і $1": "5 фунтів і 1 долар",
        "каюта № 6": "каюта номер 6",
        "столи, стільці і т. д. Далі": "столи, стільці і так далі Далі",
        "моря тощо – Прим. ред.": "моря тощо – Примітка редакції",
        "Том мав 5 метрів": "Том мав 5 метрів",
        "3 м’ячі": "3 м’ячі",
    }
    for given, expected in abbreviations.items():
        assert expand_abbreviations(given) == expected, (given, expand_abbreviations(given))


def test_dictionary_applies_stress_to_listed_words(tmp_path: Path) -> None:
    (tmp_path / "stress.txt").write_text("# names\nГленарва́н\nїї́  # pronoun\n")
    words = load_dictionary(str(tmp_path / "stress.txt"))
    assert apply_dictionary("Гле́нарван і ГЛЕНАРВАН, а́ її", words) == "Гленарва́н і ГЛЕНАРВА́Н, а́ її́"


def test_dictionary_leaves_other_forms(tmp_path: Path) -> None:
    (tmp_path / "stress.txt").write_text("Гленарва́н\n")
    words = load_dictionary(str(tmp_path / "stress.txt"))
    assert apply_dictionary("п’ять Гленарвана", words) == "п’ять Гленарвана"


def test_save_one_part_and_many(tmp_path: Path) -> None:
    d = str(tmp_path)
    assert save([b"a"], d, "001 Розділ") == [f"{d}/001 Розділ.mp3"]
    assert save([b"a", b"b"], d, "002 Розділ") == [f"{d}/002 Розділ (1).mp3", f"{d}/002 Розділ (2).mp3"]
    assert not [n for n in os.listdir(d) if n.endswith(".part")]


@pytest.fixture
def stress_index(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    index = tmp_path / "stress.json"
    index.write_text(
        json.dumps({"forms": {"йому": ["йому́"], "замок": ["замо́к", "за́мок"]}, "homographs": ["замок"]}),
        encoding="utf-8",
    )
    monkeypatch.setattr(index_builder, "INDEX", str(index))
    monkeypatch.setattr(prepare, "_index", None)


def prepared(tmp_path: Path, text: str, book_words: str = "") -> tuple[str, list[str], list[str]]:
    (tmp_path / "book.txt").write_text(book_words, encoding="utf-8")
    return prepare_text(text, str(tmp_path / "book.txt"))


@pytest.mark.usefixtures("stress_index")
def test_prepare_text_book_dictionary_wins_over_model(tmp_path: Path) -> None:
    text, _, _ = prepared(tmp_path, "У 1864 р. майорів прапор.", "майорі́в\n")
    assert "майорі́в" in text


@pytest.mark.usefixtures("stress_index")
def test_prepare_text_numbers_in_words(tmp_path: Path) -> None:
    text, _, _ = prepared(tmp_path, "У 1864 р. майорів прапор.")
    assert "ти́сяча вісімсо́т" in text


@pytest.mark.usefixtures("stress_index")
def test_prepare_text_stresses_both_words_of_a_range(tmp_path: Path) -> None:
    # The model reads «п'ятдесят–шістдесят» as one word: the first got no stress, the second a wrong one.
    text, _, _ = prepared(tmp_path, "50–60% людей")
    assert text.startswith("п'ятдеся́т – шістдеся́т")


@pytest.mark.usefixtures("stress_index")
def test_prepare_text_index_fixes_a_guessed_stress(tmp_path: Path) -> None:
    text, _, _ = prepared(tmp_path, "Йому дали книжку.")
    assert "Йому́" in text


@pytest.mark.usefixtures("stress_index")
def test_prepare_text_applies_stress_rules(tmp_path: Path) -> None:
    text, _, _ = prepared(tmp_path, "Його книжка була тут. Він пішов, коли почув.")
    assert text.startswith("Його́ кни́жка була́ ")
    assert "коли́ почу́в" in text


@pytest.mark.usefixtures("stress_index")
def test_prepare_text_reports_homographs(tmp_path: Path) -> None:
    _, _, homographs = prepared(tmp_path, "Він відкрив замок.")
    assert any(h.replace("́", "") == "замок" for h in homographs), homographs


def offline() -> tuple[int, int]:
    raise OSError("no network")


def test_prepare_text_without_index_still_works(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(index_builder, "INDEX", str(tmp_path / "missing.json"))
    monkeypatch.setattr(index_builder, "build", offline)
    monkeypatch.setattr(prepare, "_index", None)
    text, _, _ = prepared(tmp_path, "Його книжка була тут.")
    assert text.startswith("Його́ кни́жка")


def sha(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def record(folder: Path, name: str, version: int | None, text: str) -> None:
    entry: dict[str, object] = {"unsure": [], "homographs": [], "sha": sha(text)}
    if version is not None:
        entry["version"] = version
    (folder / "unsure.json").write_text(json.dumps({name: entry}), encoding="utf-8")


@pytest.fixture
def new_text(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(prepare, "prepare_text", lambda text, dictionary: ("NEW", [], []))


@pytest.mark.usefixtures("new_text")
def test_prepare_file_writes_a_missing_file_and_records_version(tmp_path: Path) -> None:
    path = tmp_path / "001 A.txt"
    prepare.prepare_file("src", str(path), "")
    assert path.read_text(encoding="utf-8") == "NEW"
    entry = json.loads((tmp_path / "unsure.json").read_text(encoding="utf-8"))["001 A.txt"]
    assert entry["version"] == prepare.PREP_VERSION
    assert entry["sha"] == sha("NEW")


@pytest.mark.usefixtures("new_text")
def test_prepare_file_leaves_a_current_file(tmp_path: Path) -> None:
    path = tmp_path / "001 A.txt"
    path.write_text("OLD", encoding="utf-8")
    record(tmp_path, "001 A.txt", prepare.PREP_VERSION, "OLD")
    prepare.prepare_file("src", str(path), "")
    assert path.read_text(encoding="utf-8") == "OLD"


@pytest.mark.usefixtures("new_text")
def test_prepare_file_refreshes_an_older_unedited_file(tmp_path: Path) -> None:
    path = tmp_path / "001 A.txt"
    path.write_text("OLD", encoding="utf-8")
    record(tmp_path, "001 A.txt", prepare.PREP_VERSION - 1, "OLD")
    prepare.prepare_file("src", str(path), "")
    assert path.read_text(encoding="utf-8") == "NEW"
    assert (tmp_path / "001 A.txt.old").read_text(encoding="utf-8") == "OLD"
    entry = json.loads((tmp_path / "unsure.json").read_text(encoding="utf-8"))["001 A.txt"]
    assert entry["version"] == prepare.PREP_VERSION


@pytest.mark.usefixtures("new_text")
def test_prepare_file_leaves_a_hand_edited_file(tmp_path: Path) -> None:
    path = tmp_path / "001 A.txt"
    path.write_text("EDITED", encoding="utf-8")
    record(tmp_path, "001 A.txt", prepare.PREP_VERSION - 1, "OLD")
    prepare.prepare_file("src", str(path), "")
    assert path.read_text(encoding="utf-8") == "EDITED"
    assert not (tmp_path / "001 A.txt.old").exists()


@pytest.mark.usefixtures("new_text")
def test_prepare_file_refreshes_a_file_with_no_record(tmp_path: Path) -> None:
    path = tmp_path / "001 A.txt"
    path.write_text("OLD", encoding="utf-8")
    prepare.prepare_file("src", str(path), "")
    assert path.read_text(encoding="utf-8") == "NEW"
    assert (tmp_path / "001 A.txt.old").read_text(encoding="utf-8") == "OLD"


@pytest.mark.usefixtures("new_text")
def test_prepare_file_treats_a_corrupt_record_file_as_empty(tmp_path: Path) -> None:
    path = tmp_path / "001 A.txt"
    path.write_text("OLD", encoding="utf-8")
    (tmp_path / "unsure.json").write_text("{not json", encoding="utf-8")
    prepare.prepare_file("src", str(path), "")
    assert path.read_text(encoding="utf-8") == "NEW"
    assert json.loads((tmp_path / "unsure.json").read_text(encoding="utf-8"))["001 A.txt"]["sha"] == sha("NEW")


@pytest.mark.usefixtures("new_text")
def test_prepare_file_treats_a_record_that_is_not_a_dict_as_none(tmp_path: Path) -> None:
    path = tmp_path / "001 A.txt"
    path.write_text("OLD", encoding="utf-8")
    (tmp_path / "unsure.json").write_text(json.dumps({"001 A.txt": ["word"]}), encoding="utf-8")
    prepare.prepare_file("src", str(path), "")
    assert path.read_text(encoding="utf-8") == "NEW"


@pytest.mark.usefixtures("new_text")
def test_prepare_file_writes_the_text_before_the_record(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    path = tmp_path / "001 A.txt"
    path.write_text("OLD", encoding="utf-8")
    record(tmp_path, "001 A.txt", prepare.PREP_VERSION - 1, "OLD")

    def crash(src: str, dst: str) -> None:
        raise OSError("crash")

    monkeypatch.setattr(prepare.os, "replace", crash)
    with pytest.raises(OSError):
        prepare.prepare_file("src", str(path), "")
    entry = json.loads((tmp_path / "unsure.json").read_text(encoding="utf-8"))["001 A.txt"]
    assert entry["sha"] == sha("OLD")  # the record was not updated before the text


def test_leftover_symbols_flag_russian_letters() -> None:
    assert prepare.leftover_symbols("Ґанок, єдність, ї, і, є") == []
    assert prepare.leftover_symbols("ыэъё") == ["ы", "э", "ъ", "ё"]


@pytest.mark.usefixtures("new_text")
def test_prepare_file_refreshes_an_unedited_file_whose_record_has_no_version(tmp_path: Path) -> None:
    path = tmp_path / "001 A.txt"
    path.write_text("OLD", encoding="utf-8")
    record(tmp_path, "001 A.txt", None, "OLD")
    prepare.prepare_file("src", str(path), "")
    assert path.read_text(encoding="utf-8") == "NEW"
    assert (tmp_path / "001 A.txt.old").read_text(encoding="utf-8") == "OLD"


def test_leftover_symbols() -> None:
    assert prepare.leftover_symbols("Це 5 °C і Hello, світ.") == ["5", "°", "C", "H", "e", "l", "o"]
    assert prepare.leftover_symbols("Глена́рван сказа́в: «Це п’ять — і ʼвсе́, м'ята, по-новому»!") == []


def text_folder(root: Path) -> Path:
    """The text folder, apart from the report and dictionary the way the voicing job lays them out."""
    folder = root / "text"
    folder.mkdir()
    return folder


def report_for(folder: Path, chapters: dict[str, str]) -> tuple[int, str]:
    """Report of chapters whose records have no `leftovers` key; texts are written to disk."""
    entry: dict[str, object] = {"unsure": [], "homographs": []}
    for name, text in chapters.items():
        (folder / name).write_text(text, encoding="utf-8")
    (folder / "unsure.json").write_text(json.dumps({name: entry for name in chapters}), encoding="utf-8")
    report = folder.parent / "report.txt"
    count = prepare.write_report(str(folder), str(report), str(folder.parent / "stresses.txt"))
    return count, report.read_text(encoding="utf-8")


def test_write_report_lists_leftovers_from_the_text_on_disk(tmp_path: Path) -> None:
    tmp_path = text_folder(tmp_path)
    count, content = report_for(tmp_path, {"001 A.txt": "Це 5 м.", "002 B.txt": "Чисто."})
    assert count == 1
    assert "# Symbols the voice skips (digits, Latin letters, signs): fix them in text/<chapter>.txt" in content
    assert "001 A.txt: 5" in content
    assert "002 B.txt" not in content


def test_write_report_drops_a_chapter_fixed_by_hand(tmp_path: Path) -> None:
    tmp_path = text_folder(tmp_path)
    report_for(tmp_path, {"001 A.txt": "Це 5 м."})
    (tmp_path / "001 A.txt").write_text("Це п’ять м.", encoding="utf-8")
    count = prepare.write_report(
        str(tmp_path), str(tmp_path.parent / "report.txt"), str(tmp_path.parent / "stresses.txt")
    )
    assert count == 0
    assert "Symbols the voice skips" not in (tmp_path.parent / "report.txt").read_text(encoding="utf-8")


def test_write_report_scans_chapters_missing_from_the_records(tmp_path: Path) -> None:
    tmp_path = text_folder(tmp_path)
    (tmp_path / "001 A.txt").write_text("Чисто.", encoding="utf-8")
    (tmp_path / "002 B.txt").write_text("Це 7 м.", encoding="utf-8")
    (tmp_path / "unsure.json").write_text(json.dumps({"001 A.txt": {"unsure": [], "homographs": []}}), encoding="utf-8")
    report = tmp_path.parent / "report.txt"
    count = prepare.write_report(str(tmp_path), str(report), str(tmp_path.parent / "stresses.txt"))
    assert count == 1
    assert "002 B.txt: 7" in report.read_text(encoding="utf-8")
