from pathlib import Path

FIXTURES = Path(__file__).parent / "fixtures"


def test_every_fixture_is_in_the_index() -> None:
    index = (FIXTURES / "README.md").read_text(encoding="utf-8")
    files = {p.stem for folder in ("songs", "steps") for p in (FIXTURES / folder).iterdir()}
    assert sorted(name for name in files if f"`{name}`" not in index) == []
