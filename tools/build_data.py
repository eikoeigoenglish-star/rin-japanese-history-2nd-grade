#!/usr/bin/env python3
"""過去問JSON（YYYY-Nkyu-nihonshi.json）から data/questions.json を作る。

使い方:  python3 tools/build_data.py <過去問フォルダ>
2級のファイルが出題データになる。1級のファイルは頻出度の集計だけに使う。
"""
import json, re, shutil, sys
from pathlib import Path

GRADE = 2
ROOT = Path(__file__).resolve().parent.parent
# 一般的すぎて「同じ論点」とは言えない語は頻出度の集計から外す
STOP = {"アメリカ", "イギリス", "スペイン", "成功", "上野", "関白", "延喜", "時宗", "軍国主義", "紀伊国"}

def plain(s):
    return re.sub(r"<rt>.*?</rt>|<[^>]*>", "", str(s))

def correct_texts(q):
    if q["type"] == "choice":
        return [plain(q["choices"][q["answer"] - 1])]
    if q["type"] == "written":
        return [plain(a) for a in q["answer"]]
    return []

def main(src):
    src = Path(src)
    exams = [json.loads(p.read_text(encoding="utf-8")) for p in sorted(src.glob("*-nihonshi.json"))]

    # 頻出度: 短い正答語が「正解」に登場する年度の数
    answers = [(e["year"], correct_texts(q)) for e in exams for s in e["sections"] for q in s["questions"]]
    terms = set()
    for _, texts in answers:
        for t in texts:
            t = t.strip("『』「」 。")
            if 2 <= len(t) <= 10 and t not in STOP and not re.search("[①②③④→ⅠⅡⅢ―－　、。]", t):
                terms.add(t)
    years = {t: {y for y, texts in answers if any(t in x for x in texts)} for t in terms}

    sections, questions = {}, []
    for e in sorted((e for e in exams if e["grade"] == GRADE), key=lambda e: e["year"]):
        number = 0
        for s in e["sections"]:
            sid = f'{e["year"]}-{s["number"]}'
            sections[sid] = {"lead": s["lead"], "passage": s["passage"]}
            for q in s["questions"]:
                number += 1
                hits = [(len(years[t]), t) for x in correct_texts(q) for t in terms if t in x]
                rounds, term = max(hits, default=(1, ""))
                item = {
                    "id": f'n{GRADE}-{e["year"]}-{number:02d}',
                    "exam": e["year"], "number": number, "answerNo": q["answerNo"],
                    "section": sid, "type": q["type"], "text": q["text"],
                    "category": q["category"], "era": q["era"], "focus": q.get("focus", []),
                    "rounds": rounds, "explanation": q["explanation"],
                }
                if rounds >= 2:
                    item["term"] = term
                for key in ("choices", "answer", "acceptedAnswers", "answerDisplay", "hint", "image", "modelAnswer", "maxChars", "cloze"):
                    if key in q:
                        item[key] = q[key]
                if "image" in q:
                    (ROOT / "images").mkdir(exist_ok=True)
                    shutil.copyfile(src / q["image"], ROOT / q["image"])
                questions.append(item)

    # 設問が参照する下線部・空欄の文が関連文(focus)に無ければ補う
    for q in questions:
        passage = sections[q["section"]]["passage"]
        refs = [rf"\({m}\)" for m in re.findall(r"下線部\(([a-z])\)", q["text"])]
        refs += [rf"（\s*{m}\s*）" for m in re.findall(r"空欄（\s*([ア-ン])\s*）", q["text"])]
        for ref in refs:
            if not any(re.search(ref, p["text"]) for p in passage if p["id"] in q["focus"]):
                found = [p["id"] for p in passage if re.search(ref, p["text"])]
                if found:
                    q["focus"] = sorted(q["focus"] + found[:1])
                elif len(re.findall(ref, q["text"])) < 2 and "史料" not in q["text"] and "条文" not in q["text"]:
                    print("要確認: 本文に参照先がありません", q["id"], ref)

    assert len({q["id"] for q in questions}) == len(questions)
    (ROOT / "data" / "questions.json").write_text(
        json.dumps({"sections": sections, "questions": questions}, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8")
    from collections import Counter
    print(len(questions), "問", Counter(q["type"] for q in questions),
          Counter(min(q["rounds"], 3) for q in questions))

if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
