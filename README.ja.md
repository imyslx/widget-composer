# Widgets and Composer

[English](README.md)

CORSAIR XENEON EDGE（2560 x 720 のタッチスクリーン）向けの、iCUE 5 の HTML ウィジェットと、
複数のウィジェットを1つにまとめるツール（Composer）です。

| | 中身 |
|---|---|
| [Ambient Window](#ambient-window) | 大きな時計と、ミックスできる環境音（雨・焚き火・風・雷・ホワイトノイズ） |
| [Calendar Card](#calendar-card) | 日付と天気予報、次の予定を、ガラスのカードで表示 |
| [PC Status](#pc-status) | CPU・メモリ・ファン・GPU・FPS・ビデオメモリを、ひと目で |
| [Now Playing](#now-playing) | PC で流れている曲を出し、再生・一時停止・曲送りのボタンで操作 |
| [Widget Composer](#widget-composer) | 複数のウィジェット（と Web ページ）を1つのウィジェットにまとめ、画面の好きな位置に置く |
| [Sound Lab](#sound-lab) | Ambient Window の音を聴いて調整するためのページ |

Windows・iCUE 5.54・XENEON EDGE で作り、確かめています。XENEON EDGE の枠の大きさは
S 840 x 344、M 840 x 696、L 1688 x 696、XL 2536 x 696 です。

## ウィジェットの入れ方

1. [icuewidget-cli](https://www.npmjs.com/package/icuewidget-cli) でパッケージを作ります。

   ```sh
   npm install -g icuewidget-cli
   icuewidget package widgets/ambient-window -o dist/ambient-window.icuewidget
   icuewidget package widgets/calendar-card -o dist/calendar-card.icuewidget
   icuewidget package widgets/pc-status -o dist/pc-status.icuewidget
   icuewidget package widgets/now-playing -o dist/now-playing.icuewidget
   ```

2. `.icuewidget` を iCUE に取り込み、XENEON EDGE の枠に置きます。

## Ambient Window

iCUE の背景（画像や動画）の上に、大きな時計と環境音を重ねるウィジェットです。

- 音は Web Audio でその場で作っていて、音声ファイルはありません。画面のどこかをタップすると
  鳴り始めます（iCUE では、ウィジェットが音を出す前にタップが要ります）。
- 右下のボタンで開くミキサーには、音ごとのスライダー、全体の音量、ミュート、プリセット
  （FOREST CAMP・RAINY TARP・RAINY STUDY・WINTER CABIN・FOCUS）があります。ミックスは、置いた
  ウィジェットごとに覚えています。
- iCUE の設定：
  - **サウンド**：環境音のオン・オフ。オフのときはミキサーを隠します。
  - **シーン**：シーン名のカードの位置（右上・左下・非表示）。
  - **時計**：時計の表示、24時間制・12時間制、月日の表示、曜日の表示。

## Calendar Card

日付・曜日・年月と、今の天気・今日の最高と最低気温、天気予報（横に広い枠では7日、狭い枠では
5日）を出すカードです。

- **次の予定**：カレンダーの次の予定を、天気予報のすぐ上に出します（「NEXT 14:00 週次の定例
  in 25 min」）。今日の予定が残っていなければ、明日の最初の予定を出します。終日の予定は出しません。
  同じ PC で [カレンダーの companion](#カレンダーの-companion) を動かしておく必要があります。
  companion が動いていないときは、その旨を出します。
- **予定の通知音**：次の予定の開始時、または 1・3・5・10・15 分前に、短い2音の通知音を鳴らします。
  時刻を選ぶまではオフです。時刻を選んだときに1回鳴るので、どんな音かを確かめられます。
- **通知のときの表示**：通知音から予定が始まるまで、カードを次の3つのどれかで目立たせます。
  「オレンジに明滅」は、背景がオレンジに3回明滅し、そのあとは予定の行がオレンジの帯で残ります。
  「枠を光が一周」は、光が枠を3周し、そのあとは枠がオレンジのまま残ります。「上の段に予定」は、
  日付と天気の場所に予定を大きく出します。動くのは最初の数秒だけです。選ぶと6秒間、見本が出ます。
- iCUE の設定：場所（都市名で検索）、°C・°F、背景のスタイル（不透明・バランス・リッチ・ライト）、
  次の予定を表示、カレンダーのリンク（iCal）、予定の通知音、通知のときの表示。
- 天気のデータは [Open-Meteo.com](https://open-meteo.com/) を使っています（API キーは要りません）。

### カレンダーの companion

iCUE のウィジェットは、カレンダーの iCal のリンクを自分では読めません（カレンダーのサービスが、
ほかのページからの読み込みを許していないため）。そこで、同じ PC で動く小さな Node.js のプログラムが、
カードの代わりにリンクを読みます：[companions/calendar](companions/calendar)。メモリの使用量を
[PC Status](#pc-status) のカードに答えるのも、この companion です。

1. [Node.js](https://nodejs.org/) 18 以降を入れてから、次を実行します。

   ```sh
   cd companions/calendar
   npm install
   npm run autostart
   ```

   `npm run autostart` は、Windows のスタートアップのフォルダにショートカットを置きます。以後は
   サインインのたびに、companion が画面を出さずに起動します。その場でも起動します。
   `npm run status` で動いているかを確かめられます。`npm run autostart:off` でショートカットを
   消し、companion を止めます。ターミナルで動かすときは `npm start` です。ファイルを更新したら、
   `npm run autostart:off` と `npm run autostart` をもう一度実行します。
2. カレンダーの iCal のリンクをコピーします。Google カレンダーなら、設定の「マイカレンダーの設定」で
   カレンダーを選び、「カレンダーの統合」にある「iCal 形式の非公開 URL」です。
3. カードの設定の **カレンダーのリンク（iCal）** に貼ります。カレンダーが複数あるときは、リンクを
   空白で区切ります。

非公開 URL を知っている人は、誰でもそのカレンダーを読めます。スクリーンショットや共有するファイルに
入れないでください。companion は：

- この PC の中だけで待ち受けます（127.0.0.1、ポート 47615）。
- iCUE のウィジェットと、この PC で開いたページにだけ答えます。
- インターネット上のホストへの http(s) のリンクだけを読みます（この PC やローカルのネットワークは
  読みません）。
- 1つのカレンダーを読みに行くのは5分に1回までです。リンクはログ
  （`%USERPROFILE%\.widget-composer-calendar\server.log`）に書きません。

繰り返しの予定、その例外、タイムゾーンは [ical.js](https://github.com/kewisch/ical.js)（MPL-2.0）で
読んでいます。`npm install` でダウンロードされます。

## PC Status

CPU・MEMORY・FAN と GPU・FPS・VRAM の6つのマスに、大きな数字と小さな行を出し、後ろに直近1分の推移を
描くカードです。

- **CPU**：負荷。下の行は、パッケージの温度と、いちばん熱いコアの温度。
- **MEMORY**：メモリの使用率。下の行は GB。iCUE のセンサーはウィジェットにメモリの使用量を渡さない
  ので、[カレンダーの companion](#カレンダーの-companion) から読みます。companion が動いていないときは、
  その旨を出します。
- **FAN**：マザーボードのファンの1つ。下の行は、ほかのファンの回転数の幅。iCUE はどれが CPU ファンかを
  渡さないので、大きく出すファンを設定（大きく出すファン）で選びます。
- **GPU**：負荷。下の行は温度。
- **FPS**：ゲーム中のフレームレートと、1フレームにかかる時間。
- **VRAM**：ビデオメモリの使用率。
- iCUE の設定：背景のスタイル（Calendar Card と同じ）、大きく出すファン。
- 値は iCUE のセンサーから読みます。iCUE は、センサーを Windows のサービス「Corsair CpuIdService」で
  読んでいます。iCUE でセンサーがすべて「使用不可」になるときは、このサービスのスタートアップの種類が
  「無効」になっていないかを確かめ（iCUE の設定は「手動」）、iCUE を終了して起動し直してください。
- iCUE がウィジェットに渡すのは、センサーの一部です。消費電力などは入っていません。

## Now Playing

PC で流れている曲のリモコンです。ジャケット・曲名・アーティストと、前の曲・再生／一時停止・次の曲の
ボタンを出します。音楽は、流しているところ（ブラウザや音楽アプリ）でそのまま流れます。Windows の
メディアの操作に出てくるものなら、ここにも出ます。

- iCUE のメディアのプラグインから読み、操作もそのプラグインで行います。companion は要りません。
- ジャケットの枠は、画像の形に合わせます（アルバムなら正方形、動画なら 16:9）。
- iCUE の設定：背景のスタイル（Calendar Card と同じ）。

## Widget Composer

iCUE は、ウィジェットを1つずつ枠に置きます。Composer は、複数のウィジェットを **1つの**
ウィジェットにまとめ、それぞれを好きな位置・大きさ・重ね順で置けるようにします。ブラウザの中だけで
動き、読み込んだものをどこかへ送ることはありません。

**編集画面を開く：** https://imyslx.github.io/widget-composer/composer/editor/
（自分の PC で動かすこともできます。下を見てください）

1. **ウィジェットを読み込む**：`.icuewidget` のパッケージかウィジェットのフォルダを読み込みます
   （ページにドロップしても読み込めます）。iCUE に入れたウィジェットは
   `%APPDATA%\Corsair\CUE5\html_widgets` にあります。同じウィジェットの新しいバージョンを
   読み込むと、それを使っているレイヤーが新しいほうに差し替わります。
2. **レイヤーを足して、枠（S・M・L・XL）の上に置く**：ドラッグで動かし、角や辺のドラッグで大きさを
   変えます。8px の格子に吸着し（Alt を押すと自由に置けます）、縦横の比率を保ちます（「Keep ratio」
   をオフにするか、Shift を押すと自由に変えられます）。重ね順・透明度・タップを受けるか・設定の
   初期値も、レイヤーごとに決められます。
   - **+ Web page**：アドレスを指定して Web ページを出すレイヤーを足します。iCUE の iFrame
     ウィジェットと同じことができます。YouTube のアドレス（動画・再生リスト・ショート・ライブ）は、
     このプロジェクトの GitHub Pages にある小さなページ（[composer/youtube](composer/youtube/index.html)）を
     通して再生します。iCUE のページからは、YouTube のプレーヤーを直接は出せないためです（「エラー 153」）。
   - **Allow outside**：レイヤーを枠の外へはみ出させて、一部だけを見せられます。
   - **Content**：レイヤー（やタブ）の中身を、枠の大きさで並び直す（Resize）か、決めた大きさで描いて
     枠に合わせて拡大・縮小する（Scale）かを選べます。Scale なら、どの大きさでも見た目が変わりません。
   - **Make a tab group**：レイヤーをタブグループにします。グループに足したレイヤーは同じ場所を
     使い、ボタンの並び（タブ）で見せるものを選びます（見えていないものも動き続けます）。タブは
     上・下・横に置け、左寄せ・右寄せと、文字・アイコン・両方・点から選べます。タブごとに文字と
     アイコン（ウィジェット自身のもの、または用意したもの）を決められます。最後に選んだタブは、
     iCUE を立ち上げ直しても戻ります。
3. **背景**（なくても構いません）：全部のレイヤーの後ろに、画像か WebM の動画を流します。
   パッケージに入り、iCUE ではまとめたウィジェットの「背景」の設定で差し替えられます。
4. **Export .icuewidget** で書き出し（作者と説明が要ります）、iCUE に取り込んで、選んだ大きさの
   枠に置きます。

読み込んだウィジェット・レイアウト・背景は、ブラウザに覚えています。**Save** と **Open** で、
レイアウトをファイルに保存したり開いたりできます。

### しくみ

まとめたウィジェットのページの上で、レイヤーはそれぞれ iframe になります。ウィジェットのファイルは
そのままコピーしています。iCUE はいちばん外側のページにしか通知を送らないので、まとめたウィジェットが、
iCUE のデータと通知を各レイヤーへ中継します。レイヤーの設定は `<レイヤー>__<名前>` に名前を変え
（同じウィジェットを2つ並べてもぶつかりません）、iCUE の設定画面では「<ウィジェット> - <グループ>」に
まとめて出します。manifest の権限はまとめ、Web ページのホストも権限に足します。

[composer/cli.mjs](composer/cli.mjs) は、レイアウトのファイルからコマンドラインで組み立てます
（`node composer/cli.mjs <layout.json>`）。例は [composer/examples/desk.json](composer/examples/desk.json)
です。

### できないこと・注意

- iCUE のウィジェットで再生できる動画は **WebM（VP8・VP9）だけ**です。H.264 の mp4 はウィジェットの
  中では再生できません（iCUE の画面全体の背景なら再生できます）。先に変換してください。たとえば
  `ffmpeg -i in.mp4 -c:v libvpx-vp9 -crf 30 -b:v 0 -an out.webm` です。
- iCUE に組み込まれたウィジェット（通知・iFrame など）は HTML のウィジェットではないので、
  読み込めません。iFrame ウィジェットの代わりには、Web ページのレイヤーを使ってください。
- CORSAIR の標準の HTML ウィジェットは、自分のフォルダの外にある共通のファイルを使っているので、
  まだ対応していません。
- iCUE のプラグイン（センサーなど）は、まとめたウィジェットのページにだけ渡されます。そこから読む
  レイヤーは動きます（PC Status はこの形です）。プラグイン自身の通知を待つレイヤーには、通知が届きません。
- レイヤーを大きくすると、ウィジェットやページが広い場所を使えるようになります。中身ごと拡大・
  縮小したいときは、Content を Scale にしてください。
- 全部のレイヤーは、iCUE の中と同じく1つのオリジンで動きます。信頼できるウィジェットだけを
  読み込んでください。

### 編集画面を自分の PC で動かす

編集画面は、プレビューに Service Worker を使うので、Web サーバー経由で開く必要があります。
このフォルダで

```sh
python -m http.server 8000
```

を実行して、http://localhost:8000/composer/editor/ を開きます。

## Sound Lab

[tools/sound-lab/index.html](tools/sound-lab/index.html) は、Ambient Window の音を鳴らし、
音ごとのすべての設定をスライダーで動かせるページです（画面は日本語です）。同じフォルダのスクリプトで
音を測れます（`node tools/sound-lab/profile.mjs`・`check-levels.mjs`・`check-bands.mjs`）。

## 注意

- CORSAIR とは関係のない、個人の制作物です。CORSAIR・iCUE・XENEON は CORSAIR の商標です。
- Composer には、ほかの人のウィジェットは入っていません。各自が持っているものを読み込んで使います。
  ほかのウィジェットには、それぞれのライセンスや規約があり、手を加えたり配ったりすることが
  認められていない場合があります。まとめたものは、自分で使う範囲に留めてください。

## ライセンス

[MIT](LICENSE)
