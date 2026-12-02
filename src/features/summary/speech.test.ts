import { describe, expect, it } from "vitest";
import { speech } from "./speech.ts";

describe("speech", () => {
  it("reads the title and level, then the text without its markdown", () => {
    expect(
      speech(
        "# T\n\n## Стисло\n\nC · https://youtu.be/x\n\n### Тема\n\n- Перше **слово** [1:02](https://youtu.be/x?t=62).\n- Друге `код`\n",
      ).text,
    ).toBe("T\n\nСтисло\n\nТема\n\nПерше слово.\nДруге код.");
  });

  it("leaves out the contents, which repeats the headings", () => {
    expect(
      speech(
        "# T\n\n### Зміст\n\n- [0:00](https://youtu.be/x?t=0) Вступ\n- [1:44](https://youtu.be/x?t=104) Далі\n\n### Вступ\n\nТекст [посилання](https://a.b) тут.",
      ).text,
    ).toBe("T\n\nВступ\n\nТекст посилання тут.");
    expect(
      speech("# T\n\n### Contents\n\n- [0:00](x) Intro\n\n### Intro\n\nText.")
        .text,
    ).toBe("T\n\nIntro\n\nText.");
  });

  it("finds the line of each heading with a video time: a section", () => {
    const { text, sections } = speech(
      "# T\n\n### Зміст\n\n- [0:00](x) Вступ\n\n### [0:00](https://youtu.be/x?t=0) Вступ\n\nТекст.\n\n\n\n### [1:44:05](https://youtu.be/x?t=6245) **Далі** і `ще`\n\nКінець.",
    );
    const lines = text.split("\n");
    expect(sections).toEqual([
      { title: "Вступ", line: 2 },
      { title: "Далі і ще", line: 6 },
    ]);
    expect(sections.map((s) => lines[s.line])).toEqual(["Вступ", "Далі і ще"]);
  });

  it("does the same for a recording, whose times are plain text", () => {
    const { text, sections } = speech(
      "# T\n\n### Зміст\n\n- [0:00] Вступ\n\n### [0:00] Вступ\n\n- Текст. [0:00]\n\n### [1:44:05] Далі\n\nКінець [1:44:10].",
    );
    expect(text).toBe("T\n\nВступ\n\nТекст.\n\nДалі\n\nКінець.");
    expect(sections).toEqual([
      { title: "Вступ", line: 2 },
      { title: "Далі", line: 6 },
    ]);
  });
});
