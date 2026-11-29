from dzhura_helper_bot.karaoke.reuse import remember, remembered, step_key


def test_step_key_changes_with_its_parts() -> None:
    assert step_key([{"a": 1}], "uk") == step_key([{"a": 1}], "uk")
    assert step_key([{"a": 1}], "uk") != step_key([{"a": 2}], "uk")
    assert step_key([{"a": 1}], "uk") != step_key([{"a": 1}], "ru")


def test_remembered_after_remember(tmp_path) -> None:
    work = str(tmp_path)
    assert not remembered(work, "align", "k1")
    remember(work, "align", "k1")
    remember(work, "singers", "s1")
    assert remembered(work, "align", "k1")
    assert not remembered(work, "align", "k2")
    assert remembered(work, "singers", "s1")
