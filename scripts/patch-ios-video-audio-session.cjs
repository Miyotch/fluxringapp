/**
 * expo-video（iOS）が、アプリ全体の音の設定を書き換えないようにする。
 *
 * expo-video は動画の作成・再生・停止のたびに AVAudioSession を設定し直す。音を出す動画が
 * 無いときは mixWithOthers を足すため、lib/audio.ts で決めた doNotMix が消え、曲の再生中に
 * ロック画面の操作が出なくなる・他のアプリの音と重なるおそれがある。
 * HOME の背景は無音の動画なので、音を出している動画が無いあいだは設定に触らせない。
 *
 * iOS の expo-video はビルド済みの部品も配られている。この変更を効かせるため、package.json の
 * expo.autolinking.ios.buildFromSource で元のコードから組む。
 */
const fs = require('fs');
const path = require('path');

const ANCHOR = `    let anyPlayerShowsNotification = videoPlayers.allObjects.contains { player in`;
const GUARD = `    // FLUX RING: silent videos must not touch the app-wide audio session.
    guard isOutputtingAudio else { return }
`;

function patch(root = path.resolve(__dirname, '..')) {
  const file = path.join(root, 'node_modules/expo-video/ios/VideoManager.swift');
  const source = fs.readFileSync(file, 'utf8');
  if (source.includes(GUARD)) return;
  if (source.split(ANCHOR).length !== 2) throw Error('Unsupported expo-video source: VideoManager.swift');
  fs.writeFileSync(file, source.replace(ANCHOR, GUARD + ANCHOR));
}

module.exports = patch;
if (require.main === module) patch(process.argv[2]);
