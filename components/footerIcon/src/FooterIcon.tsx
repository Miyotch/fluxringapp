import React from 'react';
import { Image } from 'react-native';

export type FooterIconName = 'home' | 'playlist' | 'media' | 'settings';

type Props = {
  name: FooterIconName;
  /** 選んでいるタブだけ true（塗りの絵とシアンに替わる） */
  focused: boolean;
  /** iPad など横長のタブレットは 'tablet' */
  variant?: 'phone' | 'tablet';
};

const IMG = {
  phone: {
    home: { off: require('../assets/home_off_phone.png'), on: require('../assets/home_on_phone.png') },
    playlist: { off: require('../assets/playlist_off_phone.png'), on: require('../assets/playlist_on_phone.png') },
    media: { off: require('../assets/media_off_phone.png'), on: require('../assets/media_on_phone.png') },
    settings: { off: require('../assets/settings_off_phone.png'), on: require('../assets/settings_on_phone.png') },
  },
  tablet: {
    home: { off: require('../assets/home_off_tablet.png'), on: require('../assets/home_on_tablet.png') },
    playlist: { off: require('../assets/playlist_off_tablet.png'), on: require('../assets/playlist_on_tablet.png') },
    media: { off: require('../assets/media_off_tablet.png'), on: require('../assets/media_on_tablet.png') },
    settings: { off: require('../assets/settings_off_tablet.png'), on: require('../assets/settings_on_tablet.png') },
  },
};
const SIZE = { phone: 24, tablet: 26 };

/** 絵だけの部品。読み上げは、タブ側の文字（ホームなど）と選択中の状態に任せる */
export default function FooterIcon({ name, focused, variant = 'phone' }: Props) {
  const s = SIZE[variant];
  return <Image source={IMG[variant][name][focused ? 'on' : 'off']} style={{ width: s, height: s }} fadeDuration={0} accessible={false} />;
}
