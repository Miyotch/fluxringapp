アプリに入れている書体（どれも SIL Open Font License 1.1）

NotoSansJP-Regular.ttf / NotoSansJP-Medium.ttf   画面の文字、カード裏（曲名以外）  OFL_NotoSansJP.txt
NotoSerifJP-Regular.ttf                          曲名（画面・カード裏）            OFL_NotoSerifJP.txt
Spectral-Regular.ttf / Spectral-Medium.ttf       スリープタイマーの残り時間・金額  OFL_Spectral.txt

登録は app.json の plugins「expo-font」。名前はファイル名と同じ。増減したらビルドし直しが必要。
どの文字にどれを使うかは components/text/AppText.tsx で決まる。画面では components/text/UiText.tsx を使う。
Skia で描くカード裏は lib/skiaFonts.ts で同じファイルを読み込む。
