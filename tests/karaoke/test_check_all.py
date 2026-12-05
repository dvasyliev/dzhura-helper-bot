from dzhura_helper_bot.karaoke.check_all import compare, format_changes, summarize

OLD = {
    "a": [{"check": "overlap", "at": 1.0, "text": "x"}, {"check": "hang", "at": 2.0, "text": "y"}],
    "b": [{"check": "hang", "at": 3.0, "text": "z"}],
    "c": [],
}
NEW = {
    "a": [{"check": "overlap", "at": 1.0, "text": "x"}, {"check": "squeezed", "at": 5.0, "text": "w"}],
    "b": [{"check": "hang", "at": 3.0, "text": "z"}],
    "c": [],
    "d": [{"check": "hang", "at": 1.0, "text": "q"}],
}


def test_summarize_counts_each_check_over_all_songs() -> None:
    assert summarize(NEW) == {"hang": 2, "overlap": 1, "squeezed": 1}


def test_compare_lists_only_changed_songs_with_new_problems_and_gone_ones() -> None:
    changes = compare(OLD, NEW)
    assert list(changes) == ["a", "d"]
    assert [p["check"] for p in changes["a"]["new"]] == ["squeezed"]
    assert [p["check"] for p in changes["a"]["gone"]] == ["hang"]
    assert [p["check"] for p in changes["d"]["new"]] == ["hang"]


def test_compare_of_equal_runs_is_empty() -> None:
    assert compare(NEW, NEW) == {}
    assert format_changes({}) == "no changes"


def test_format_puts_new_problems_before_gone_ones() -> None:
    text = format_changes(compare(OLD, NEW))
    assert text.index("+ squeezed") < text.index("- hang")
