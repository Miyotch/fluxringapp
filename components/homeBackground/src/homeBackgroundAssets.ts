// 自動生成。手で書き換えないでください（値は素材と対になっています）。
// Metro は @2x / @3x の付いた画像を、付けない名前の require で読み込みます。

export type Twinkle = { source: number; left: number; top: number; min: number; period: number; phase: number };
export type BackgroundSet = {
  /** 基準の画面の大きさ（pt）。全ての層をこの大きさで重ねます */
  width: number; height: number;
  videoHevc: number; videoH264: number;
  still: number; starsFixed: number; starsDrift: number;
  twinkles: Twinkle[];
};

export const phone: BackgroundSet = {
  width: 402, height: 874,
  videoHevc: require('../assets/phone/nebula_hevc.mp4'),
  videoH264: require('../assets/phone/nebula_h264.mp4'),
  still: require('../assets/phone/still.png'),
  starsFixed: require('../assets/phone/stars_fixed.png'),
  starsDrift: require('../assets/phone/stars_drift.png'),
  twinkles: [
    { source: require('../assets/phone/twinkle/twinkle_01.png'), left: 192.0, top: 80.0, min: 0.415, period: 3.381, phase: 3.362 },
    { source: require('../assets/phone/twinkle/twinkle_02.png'), left: 174.0, top: 684.6666666666666, min: 0.334, period: 3.311, phase: 0.549 },
    { source: require('../assets/phone/twinkle/twinkle_03.png'), left: 112.3333, top: 66.0, min: 0.221, period: 2.677, phase: 1.593 },
    { source: require('../assets/phone/twinkle/twinkle_04.png'), left: 298.3333, top: 683.3333333333334, min: 0.215, period: 5.439, phase: 1.37 },
    { source: require('../assets/phone/twinkle/twinkle_05.png'), left: 384.3333, top: 690.3333333333334, min: 0.308, period: 3.497, phase: 3.287 },
    { source: require('../assets/phone/twinkle/twinkle_06.png'), left: 357.3333, top: 707.6666666666666, min: 0.289, period: 3.947, phase: 2.404 },
    { source: require('../assets/phone/twinkle/twinkle_07.png'), left: 41.0, top: 706.3333333333334, min: 0.518, period: 6.048, phase: 5.546 },
    { source: require('../assets/phone/twinkle/twinkle_08.png'), left: 249.0, top: 563.0, min: 0.22, period: 3.71, phase: 3.687 },
  ],
};

export const tablet: BackgroundSet = {
  width: 1366, height: 1024,
  videoHevc: require('../assets/tablet/nebula_hevc.mp4'),
  videoH264: require('../assets/tablet/nebula_h264.mp4'),
  still: require('../assets/tablet/still.png'),
  starsFixed: require('../assets/tablet/stars_fixed.png'),
  starsDrift: require('../assets/tablet/stars_drift.png'),
  twinkles: [
    { source: require('../assets/tablet/twinkle/twinkle_01.png'), left: 594.0, top: 166.5, min: 0.516, period: 5.022, phase: 2.489 },
    { source: require('../assets/tablet/twinkle/twinkle_02.png'), left: 814.0, top: 89.0, min: 0.248, period: 3.826, phase: 1.306 },
    { source: require('../assets/tablet/twinkle/twinkle_03.png'), left: 245.0, top: 837.5, min: 0.222, period: 5.896, phase: 3.888 },
    { source: require('../assets/tablet/twinkle/twinkle_04.png'), left: 60.0, top: 891.0, min: 0.299, period: 5.097, phase: 2.454 },
    { source: require('../assets/tablet/twinkle/twinkle_05.png'), left: 480.5, top: 903.0, min: 0.481, period: 2.886, phase: 2.703 },
    { source: require('../assets/tablet/twinkle/twinkle_06.png'), left: 1109.0, top: 817.0, min: 0.256, period: 5.571, phase: 0.798 },
    { source: require('../assets/tablet/twinkle/twinkle_07.png'), left: 975.5, top: 905.0, min: 0.287, period: 4.134, phase: 0.583 },
    { source: require('../assets/tablet/twinkle/twinkle_08.png'), left: 1190.5, top: 35.5, min: 0.51, period: 4.233, phase: 0.02 },
    { source: require('../assets/tablet/twinkle/twinkle_09.png'), left: 965.0, top: 165.5, min: 0.274, period: 3.559, phase: 1.109 },
    { source: require('../assets/tablet/twinkle/twinkle_10.png'), left: 360.5, top: 857.0, min: 0.333, period: 3.409, phase: 2.391 },
    { source: require('../assets/tablet/twinkle/twinkle_11.png'), left: 1064.5, top: 94.5, min: 0.494, period: 3.033, phase: 1.273 },
    { source: require('../assets/tablet/twinkle/twinkle_12.png'), left: 89.5, top: 47.5, min: 0.435, period: 5.715, phase: 3.354 },
    { source: require('../assets/tablet/twinkle/twinkle_13.png'), left: 483.5, top: 339.5, min: 0.386, period: 4.585, phase: 3.459 },
    { source: require('../assets/tablet/twinkle/twinkle_14.png'), left: 659.0, top: 547.5, min: 0.457, period: 2.797, phase: 1.698 },
    { source: require('../assets/tablet/twinkle/twinkle_15.png'), left: 1272.0, top: 427.5, min: 0.287, period: 3.626, phase: 0.365 },
    { source: require('../assets/tablet/twinkle/twinkle_16.png'), left: 932.0, top: 521.5, min: 0.349, period: 5.516, phase: 0.532 },
  ],
};
