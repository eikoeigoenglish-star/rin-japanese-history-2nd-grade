# 歴史能力検定 日本史2級 トレーニング

過去問15回分（2008〜2012年、2016〜2025年）750問の学習サイトです。サーバーも外部APIも不要な静的サイトです。

## 公開する（GitHub Pages）
1. このフォルダの中身をリポジトリの直下に置く
2. Settings → Pages で、そのブランチの「/ (root)」を指定する

公開前に `CREDITS.txt` の写真・図版の取得元と利用条件を確認してください（現在は未確認です）。地図の出典はページ下部に表示しています。

## 手元で試す
`index.html` を直接開くと問題を読み込めません。次のようにサーバー経由で開きます。

    python3 -m http.server 8000
    # ブラウザで http://localhost:8000/

## 構成
| ファイル | 内容 |
|---|---|
| index.html / style.css / app.js | 画面と学習エンジン |
| data/questions.json | 問題データ（本文・問題・正答・解説） |
| data/modes.json | 追加の学習モード（今は空） |
| images/ | 設問の図版 |
| tools/build_data.py | 過去問JSONから questions.json を作る |

## 問題の追加・修正
過去問フォルダ（`YYYY-2kyu-nihonshi.json` など）を直して、次を実行します。

    python3 tools/build_data.py <過去問フォルダ>

年度のボタンはデータから自動で増えます。問題IDが「年度＋通し番号」なので、問題を直しても学習履歴は残ります。

## 模試・テーマ対策を追加する
`questions.json` と同じ形式のファイルを `data/` に置き、`data/modes.json` に書くと、切替タブが出ます。進捗は `storageKey` ごとに別々に保存されます。

    [{"id":"mock1","label":"独自模試","file":"mock1.json","storageKey":"rk2-mock1-v1","active":true}]

形式: `{"sections": {...}, "questions": [...]}`。各問題には `id, exam, number, section, type(choice/written/essay), text, category, era, focus, rounds, explanation` が必要です。四択は `choices` と `answer`（1〜4）、記述は `answer`（許容する表記の配列）、論述は `modelAnswer, maxChars, cloze` を持ちます。

## ほかの試験に移植する
`app.js` 冒頭の `SITE`・`ERAS`・`CATEGORIES`・`FILTERS`、`index.html` の見出し、データを差し替えます。`storageKey` も必ず変えてください（同じドメインで履歴が混ざります）。

## 採点と集計のルール
- 記述は空白・かぎ括弧・一部の異体字を無視して照合します。表記ゆれは結果画面で直せます。
- 正答が複数認められている設問は、どれを選んでも正解です。
- 出題問数は形式ごとに選びます。選択肢と初期値は `app.js` の `TYPE_COUNTS` で変えられます。
- 頻出度は、正解に出た用語（10字以内）が何年分の正解に登場するかを文字一致で数えた目安です。1級と2級の過去問を対象にしています（再生成には両方のファイルを同じフォルダに置きます）。
- 合格ラインは60%です。配点ではなく、正答した問題数の割合で判定します。
- 学習履歴はそのブラウザ内にだけ保存されます。
