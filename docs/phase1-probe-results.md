# Phase 1：iCUE で iframe を重ねるときの確認結果

2026-11-28、`composer/probe/`（Composer Probe 0.1.0）を iCUE 5.54.46 に取り込み、XENEON EDGE の L の横の枠で確かめた結果。比較のため、同じページを Edge（`file://` で直接開いたもの）でも動かした。

## 結果

| 確かめたこと | iCUE | Edge |
|---|---|---|
| ページのオリジン | `file://` | `null` |
| 親から、`src` で開いた iframe の中を JS で触れるか | 触れる | 触れない（`SecurityError`） |
| 親から、`srcdoc` で作った iframe の中を触れるか | 触れる | 触れる |
| `srcdoc` の中で `<base>` を使って子のフォルダの script を読めるか | 読める | 読める |
| 親から自分のフォルダのファイルを `fetch` できるか | できる | できない |
| iCUE が iframe の中にも変数（`iCUE`・設定値・`uniqueId`）を入れるか | 入れる | ― |
| iCUE が iframe の中の `icueEvents` を呼ぶか | 呼ばない（子に届いた通知の回数は、親が中継した回数と同じ） | ― |
| 設定を変えたあと、子から変数名で読んだ設定値が新しくなるか | なる（親が値を入れて `onDataUpdated` を呼んだあと） | ― |
| 子から外部（`open-meteo.com`）へ通信できるか | できる（manifest の権限で） | できる |
| 子の `localStorage` | 使える | 使える |
| 子でタップしたあとに `AudioContext` で音が鳴るか | 鳴る（manifest の `speaker` の権限で） | ― |
| タップが親と子のそれぞれに届くか | 届く（実機の XENEON EDGE でタップして確認） | ― |
| 前面の iframe を `pointer-events: none` にしたとき、タップが後ろに届くか | 届く | ― |
| 前面の iframe の要素に掛けた `backdrop-filter` で、後ろの iframe がぼけるか | ぼける | ぼける |
| 設定画面用のモジュールをサブフォルダ（`child/modules/`）に置けるか | 置ける | ― |

## 分かったこと

- ウィジェットを重ねるには、iframe にそのまま URL を入れれば足りる。`srcdoc` や、子の HTML の書き換えは要らない。
- 親は、iCUE から受けた通知（`onICUEInitialized` / `onDataUpdated`）を、子の `icueEvents` へ中継する必要がある。iCUE は子の通知を呼ばないため。
- ウィジェットの中では、ぼかしは同じウィジェットの中で後ろにある iframe には効く。iCUE のダッシュボードの背景には効かない（カレンダーのカードで確かめた）。
