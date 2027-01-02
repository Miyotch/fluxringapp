// 星雲・星・線・輪・大きいアイコン・ロゴを、1枚の GLView に描きます。
// 使うのは expo-gl と expo-asset だけです。
import { Asset } from 'expo-asset';
import type { ExpoWebGLRenderingContext } from 'expo-gl';
import { LOGO, RING, TIME, type Layout } from './config';

type GL = ExpoWebGLRenderingContext;
const TAU = Math.PI * 2;
export const clamp = (x: number, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
export const mix = (a: number, b: number, k: number) => a + (b - a) * k;
const ease = (x: number) => x * x * (3 - 2 * x);
/** a から b の間を、なめらかに 0→1 */
export const smooth = (x: number, a: number, b: number) => ease(clamp((x - a) / (b - a)));

/** 1コマ分の状態。動きはすべて、この値から決まります */
export type Frame = {
  /** 進み。0＝1枚目、1＝2枚目、2＝3枚目、3＝終わり（今ある画面が見えている） */
  p: number;
  /** 開いてからの秒 */
  open: number;
  /** 3枚目に着いてからの秒（着く前は 0） */
  ring: number;
  /** 波の時計 */
  wave: number;
  /** 星雲の時計 */
  sky: number;
  /** 音の波の高さ 0〜1 */
  swell: number;
  reduced: boolean;
};

// 回転の速さ：0.4秒ほどで上がり、長く尾を引いて 0 になる。面積を 1 にそろえ、必ず決めた回数でちょうど止める
const speed = (x: number) => (x <= 0 || x >= 1 ? 0 : smooth(x, 0, 0.13) * Math.exp(-3.1 * x) * (1 - x) ** 1.6);
const table: number[] = [0];
for (let i = 1; i <= 400; i++) table[i] = table[i - 1]! + speed((i - 0.5) / 400);
const spinAngle = (x: number) => {
  const k = clamp(x) * 400;
  const i = Math.min(399, Math.floor(k));
  return (mix(table[i]!, table[i + 1]!, k - i) / table[400]!) * TIME.spin.turns * TAU;
};

// ---------------------------------------------------------------- シェーダー
const H = 'precision highp float;\n';
const QUAD_VS = H + `attribute vec2 a;uniform vec4 uRect;uniform vec2 uView;varying vec2 v;
void main(){v=a;vec2 q=uRect.xy+a*uRect.zw;gl_Position=vec4(q.x/uView.x*2.-1.,1.-q.y/uView.y*2.,0.,1.);}`;

/** 絵をそのまま置く。uSrc は切り出す範囲、uPre=1 は透明度を掛けた絵へ直す時。uCalm（中心と半径）の内側を uK だけ弱める */
const IMAGE_FS = H + `varying vec2 v;uniform sampler2D x;uniform vec4 uSrc,uCalm;uniform float uAlpha,uPre,uK;
void main(){vec4 c=texture2D(x,uSrc.xy+v*uSrc.zw);if(uPre>.5)c.rgb*=c.a;gl_FragColor=c*uAlpha*(1.-uK*(1.-smoothstep(.7,1.,length((v-uCalm.xy)/uCalm.zw))));}`;

/** 星雲：ホームと同じ絵を、渦のある流れに乗せる。16秒周期の流れを二枚ずらして継ぎ目を消す
 *  格子の乱数 j は整数だけで計算する。h は GPU ごとの小さな誤差で値が大きく変わり、
 *  格子の境目で星雲に横の段差が出るため、仕上げの細かいざらつきにだけ使う */
const NEBULA_FS = H + `varying vec2 v;uniform sampler2D x;uniform float t,r,g,d;
float h(vec2 p){p=fract(p*vec2(123.34,345.45));p+=dot(p,p+34.345);return fract(p.x*p.y);}
float q(float x){return mod(x+.5,121.)-.5;}
float m1(float x){return q((22.*x+1.)*x);}
float j(vec2 i){return (m1(q(m1(q(i.x+110.))+i.y+40.))+.5)/121.;}
float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*f*(f*(f*6.-15.)+10.);return mix(mix(j(i),j(i+vec2(1,0)),f.x),mix(j(i+vec2(0,1)),j(i+vec2(1,1)),f.x),f.y);}
float s(vec2 p){return n(p*2.1+vec2(3.1,t*.035))+.42*n(p*4.7+vec2(t*.05,9.7));}
vec2 fl(vec2 p){const float e=.03;return vec2(s(p+vec2(0,e))-s(p-vec2(0,e)),s(p-vec2(e,0))-s(p+vec2(e,0)))/(2.*e);}
vec3 k(vec2 p){p=(p-.5)*.8+.5;vec3 c=vec3(0);for(int i=0;i<4;i++){vec2 o=vec2(i<2?-1.:1.,(i==0||i==2)?-1.:1.)*vec2(.009/r,.009);vec2 z=clamp(p+o,.002,.998);c+=texture2D(x,vec2(z.x,1.-z.y)).rgb;}return c*.25;}
void main(){vec2 w=vec2(v.x,1.-v.y),p=vec2(w.x*r,w.y),f=fl(p)*vec2(1./r,1.);f+=vec2(.35,.16);
float a=fract(t/16.),b=fract(t/16.+.5),m=abs(a*2.-1.);vec2 o=vec2(d*.05,0.);
vec3 c=mix(k(w+o-f*(a-.5)*.21),k(w+o-f*(b-.5)*.21),m);
float l=max(c.b,max(c.r,c.g));c*=1.+g*smoothstep(.16,.5,l);
gl_FragColor=vec4(c+(h(gl_FragCoord.xy*.013+fract(t))-.5)/255.,1.);}`;

/** 線：1枚目は波、2枚目で静まり、3枚目で輪に閉じる。輪は十二のねじれ（6山の表と裏）＝アイコンと同じ構造 */
const LINE_VS = H + `attribute vec3 a; // x:線に沿った位置0〜1  y:線の番号-.5〜.5  z:線の左右±1
uniform vec2 uView,uC;uniform float uM,uT,uR,uAmp,uCalm,uTw,uRot,uScale,uW,uFrom,uLen,uBold,uLight;varying float vD,vHw,vU,vX,vA,vE;
const float TAU=6.28318530718;
vec2 pt(float f,float u){float len=mix(uView.x+24.,TAU*uR,uM),s=(f-.5)*len,em=uM*uM*(3.-2.*uM),w=0.;
if(em<1.){float g=.5+s/uView.x,z=sin(g*5.0265482+uT*.17+.4);
w=(1.-em)*(uAmp*(sin(g*5.1+uT*.42+u*1.5)*.62+sin(g*8.6-uT*.31+u*2.6)*.3)*(.35+.65*z*z)+u*uAmp*(.62*sin(g*6.3+uT*.24)+uCalm*(1.25*sin(g*4.1-uT*.2+1.2)+.55*sin(g*9.2+uT*.27))));}
float a=(f-.5)*TAU;w+=em*(u*uTw*sin(6.*a+uT*.22)+uTw*.07*sin(2.*a-uT*.3));
if(uM<.002)return vec2(s,w);
float k=len/(TAU*uM),b=s/k,h=sin(b*.5);return vec2((k+w)*sin(b),w*cos(b)-2.*k*h*h);}
void main(){float f=uFrom+a.x*uLen-uLight*abs(a.y)*.045;vE=smoothstep(0.,.05,f)*(1.-smoothstep(.95,1.,f));f=clamp(f,0.,1.);vA=a.x;vec2 c=pt(f,a.y),t=normalize(pt(f+.002,a.y)-pt(f-.002,a.y));
float bold=abs(a.y+.0238)<.01?uBold:1.;vHw=uW*bold*.5;if(uLight>.5)vHw*=mix(.35,1.,a.x)*(1.-.75*smoothstep(.94,1.,a.x));float e=vHw+1./uScale;vD=a.z*e;vU=a.y;
c+=vec2(-t.y,t.x)*vD;vX=uM>.5?(c.x+uR)/(2.*uR):(uC.x+c.x)/uView.x;
c.y+=uR;float cr=cos(uRot),sr=sin(uRot);c=vec2(c.x*cr-c.y*sr,c.x*sr+c.y*cr);c.y-=uR;c+=uC;
gl_Position=vec4(c.x/uView.x*2.-1.,1.-c.y/uView.y*2.,0.,1.);}`;
const COLOR = `vec3 bar(float x){x=clamp(x,0.,1.);vec3 a=vec3(150.,120.,240.),b=vec3(104.,140.,250.),c=vec3(84.,190.,240.),d=vec3(120.,226.,232.);
return (x<.38?mix(a,b,x/.38):x<.7?mix(b,c,(x-.38)/.32):mix(c,d,(x-.7)/.3))/255.;}`;
const LINE_FS = H + COLOR + `varying float vD,vHw,vU,vX,vA,vE;uniform float uAlpha,uScale,uLight;
void main(){float c=clamp((vHw-abs(vD))*uScale+.5,0.,min(1.,vHw*2.*uScale));
vec3 k=uLight>.5?vec3(.875,.957,1.):bar(vX);float a=uAlpha*c*(uLight>.5?pow(max(vA,0.),2.4)*(1.-smoothstep(.96,1.,vA))*vE:1.-abs(vU)*.9);gl_FragColor=vec4(k*a,a);}`;
/** 輪を一周する光の頭 */
const GLOW_FS = H + `varying vec2 v;uniform float uAlpha;
void main(){float d=length(v-.5)*2.;vec4 a=vec4(225.,245.,255.,.8*255.)/255.,b=vec4(140.,205.,255.,.28*255.)/255.,c=vec4(120.,180.,255.,0.)/255.;
vec4 k=d<.25?mix(a,b,d/.25):mix(b,c,clamp((d-.25)/.75,0.,1.));float o=k.a*uAlpha;gl_FragColor=vec4(k.rgb*o,o);}`;
/** 大きいアイコン：直前の1コマ分の回転を最大20枚重ねた残像。輪と入れ替わる間だけ、輪の線と同じ色から始める */
const RING_FS = H + `varying vec2 v;uniform sampler2D x;uniform float uAlpha,uRot,uOm,uN;
vec3 bar(float t){t=clamp(t,0.,1.);vec3 a=vec3(132.,104.,240.),b=vec3(92.,128.,250.),c=vec3(70.,180.,244.),d=vec3(104.,222.,236.);
return (t<.4?mix(a,b,t/.4):t<.72?mix(b,c,(t-.4)/.32):mix(c,d,(t-.72)/.28))/255.;}
void main(){vec2 q=v-.5;if(dot(q,q)>.25)discard;vec4 c=vec4(0.);
for(int i=0;i<20;i++){float f=float(i);if(f>=uN)break;float a=uRot-uOm*(uN>1.?f/(uN-1.):0.),s=sin(a),k=cos(a);c+=texture2D(x,vec2(q.x*k+q.y*s,-q.x*s+q.y*k)+.5);}
c/=uN;float m=uAlpha<.999?pow(1.-uAlpha,.7):0.;c.rgb=mix(c.rgb,bar(v.x)*c.a,m);gl_FragColor=c*uAlpha;}`;
const LOGO_FS = H + `varying vec2 v;uniform sampler2D x;uniform vec4 uSrc;uniform float uAlpha;
void main(){float a=texture2D(x,uSrc.xy+v*uSrc.zw).a*uAlpha;gl_FragColor=vec4(vec3(.945,.953,.988)*a,a);}`;

// ---------------------------------------------------------------- 描く
type Program = { p: WebGLProgram; u: (name: string) => WebGLUniformLocation | null; a: number };
type Tex = { t: WebGLTexture; w: number; h: number };

function program(gl: GL, vs: string, fs: string): Program {
  const p = gl.createProgram()!;
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
    gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'link');
  const cache: Record<string, WebGLUniformLocation | null> = {};
  return { p, a: gl.getAttribLocation(p, 'a'), u: (n) => (n in cache ? cache[n]! : (cache[n] = gl.getUniformLocation(p, n))) };
}

function texParams(gl: GL, mip = false) {
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
}

/** expo-gl が端末で読めるのは PNG と JPEG だけです（webp は使えません） */
async function load(source: number): Promise<{ asset: any; w: number; h: number }> {
  const asset = Asset.fromModule(source);
  await asset.downloadAsync();
  const w = asset.width ?? 0;
  const h = asset.height ?? 0;
  if (typeof document === 'undefined') return { asset, w, h };
  const img = new Image(); // Web で確かめる時だけ
  img.src = asset.localUri ?? asset.uri;
  await img.decode();
  return { asset: img, w: img.naturalWidth, h: img.naturalHeight };
}

export type SceneImages = { nebula: number; starsFixed: number; starsDrift: number; w: number; h: number };

/** valid が false になったら（時間切れ、面の作り直し）、古い面には何も描かずに null を返す */
export async function createScene(gl: GL, sky: SceneImages, valid: () => boolean) {
  const files = await Promise.all([sky.nebula, sky.starsFixed, sky.starsDrift, RING.image, LOGO.image].map(load));
  if (!valid()) return null;
  const maxSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;

  const image = program(gl, QUAD_VS, IMAGE_FS);
  const nebula = program(gl, QUAD_VS, NEBULA_FS);
  const line = program(gl, LINE_VS, LINE_FS);
  const glow = program(gl, QUAD_VS, GLOW_FS);
  const ring = program(gl, QUAD_VS, RING_FS);
  const logo = program(gl, QUAD_VS, LOGO_FS);

  const buffer = (target: number, data: Float32Array | Uint16Array) => {
    const b = gl.createBuffer()!;
    gl.bindBuffer(target, b);
    gl.bufferData(target, data, gl.STATIC_DRAW);
    return b;
  };
  const quadBuf = buffer(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]));
  const strip = (us: number[], n: number) => {
    const v: number[] = [];
    const ix: number[] = [];
    us.forEach((u, j) => {
      const base = j * (n + 1) * 2;
      for (let i = 0; i <= n; i++) {
        v.push(i / n, u, -1, i / n, u, 1);
        if (i < n) {
          const k = base + i * 2;
          ix.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
        }
      }
    });
    return { v: buffer(gl.ARRAY_BUFFER, new Float32Array(v)), i: buffer(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(ix)), n: ix.length };
  };
  const LINES = 22;
  const band = strip(Array.from({ length: LINES }, (_, j) => j / (LINES - 1) - 0.5), 260);
  const tail = strip([-0.45, -0.27, -0.09, 0.09, 0.27, 0.45], 48);

  let view: [number, number] = [1, 1];
  const use = (g: Program) => {
    gl.useProgram(g.p);
    gl.uniform2f(g.u('uView'), view[0], view[1]);
  };
  const quad = (g: Program, x: number, y: number, w: number, h: number) => {
    gl.uniform4f(g.u('uRect'), x, y, w, h);
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    gl.enableVertexAttribArray(g.a);
    gl.vertexAttribPointer(g.a, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  };
  const target = (w: number, h: number) => {
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    texParams(gl);
    const f = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    return { t, f, w, h };
  };

  gl.activeTexture(gl.TEXTURE0);
  gl.disable(gl.DEPTH_TEST);
  gl.disable(gl.CULL_FACE);
  const upload = (f: { asset: any; w: number; h: number }): Tex => {
    if (f.w > maxSize || f.h > maxSize) throw new Error('texture too large');
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, f.asset);
    texParams(gl);
    return { t, w: f.w, h: f.h };
  };
  /** 透明のある絵は、端末ごとの縁の黒ずみを防ぐため、透明度を掛けた絵へ一度だけ描き直す */
  const premultiply = (f: { asset: any; w: number; h: number }, mip: boolean): Tex => {
    const src = upload(f);
    const out = target(f.w, f.h);
    gl.viewport(0, 0, f.w, f.h);
    gl.disable(gl.BLEND);
    gl.bindTexture(gl.TEXTURE_2D, src.t);
    view = [1, 1];
    use(image);
    // 描いた先は上下が逆になるので、逆さに描いて、絵の向きをそろえる
    gl.uniform4f(image.u('uSrc'), 0, 1, 1, -1);
    gl.uniform1f(image.u('uAlpha'), 1);
    gl.uniform1f(image.u('uPre'), 1);
    gl.uniform1f(image.u('uK'), 0);
    gl.uniform4f(image.u('uCalm'), 0, 0, 1, 1);
    quad(image, 0, 0, 1, 1);
    gl.deleteFramebuffer(out.f);
    gl.deleteTexture(src.t);
    gl.bindTexture(gl.TEXTURE_2D, out.t);
    if (mip) gl.generateMipmap(gl.TEXTURE_2D);
    texParams(gl, mip);
    return { t: out.t, w: f.w, h: f.h };
  };
  const nebulaTex = upload(files[0]!);
  const starsA = premultiply(files[1]!, false);
  const starsB = premultiply(files[2]!, false);
  const ringTex = premultiply(files[3]!, true);
  const logoTex = premultiply(files[4]!, true);

  const nebulaOut = target(Math.round(sky.w * 0.75), Math.round(sky.h * 0.75));
  let lineOut: ReturnType<typeof target> | null = null;
  let nebulaAt = -1;

  /** calm：この範囲（画面の座標の中心と半径）だけ、k の強さで弱める */
  const picture = (t: WebGLTexture, x: number, y: number, w: number, h: number, flip = false, calm?: { cx: number; cy: number; rx: number; ry: number; k: number }) => {
    use(image);
    gl.bindTexture(gl.TEXTURE_2D, t);
    if (flip) gl.uniform4f(image.u('uSrc'), 0, 1, 1, -1);
    else gl.uniform4f(image.u('uSrc'), 0, 0, 1, 1);
    gl.uniform1f(image.u('uAlpha'), 1);
    gl.uniform1f(image.u('uPre'), 0);
    gl.uniform1f(image.u('uK'), calm ? calm.k : 0);
    if (calm) gl.uniform4f(image.u('uCalm'), (calm.cx - x) / w, (calm.cy - y) / h, calm.rx / w, calm.ry / h);
    quad(image, x, y, w, h);
  };

  function draw(L: Layout, s: Frame, now: number) {
    const { p, reduced } = s;
    const bw = gl.drawingBufferWidth;
    const bh = gl.drawingBufferHeight;
    const px = bw / L.W;
    gl.clearColor(0.031, 0.051, 0.165, 1);

    // ---- 動きの計算
    const line0 = Math.max(smooth(s.open, TIME.line1[0], TIME.line1[1]), smooth(p, 0, 0.6));
    const calm = smooth(p, 0.1, 1);
    const closeRaw = ease(clamp((p - 1.12) / 0.8));
    const close = closeRaw > 0.998 ? 1 : closeRaw;
    const spinX = clamp((s.ring - TIME.spin.at) / TIME.spin.length);
    const rot = reduced ? 0 : spinAngle(spinX);
    const omega = reduced ? 0 : Math.min(0.42, (rot - spinAngle(spinX - 0.016 / TIME.spin.length)) * 1.15);
    const swap = reduced ? smooth(s.ring, 1.2, 2.4) : smooth(spinX, TIME.spin.swap[0], TIME.spin.swap[1]);
    const leave3 = 1 - smooth(p, 2.08, 2.5);
    const breath = reduced ? 0 : Math.sin(s.wave * 0.8);
    const R = L.R * (1 + 0.006 * breath);
    const y = L.lineY;
    const lineAlpha = line0 * (1 + 0.35 * smooth(p, 1.4, 2)) * (1 - swap) * leave3;
    const T = reduced ? 3 : s.wave;
    const shift = reduced ? 0 : p; // 動きを減らす設定では、星と星雲の横の動きも止める

    // ---- 星雲（30コマ／秒、小さく描いて広げる）
    if (now - nebulaAt > 0.03 || nebulaAt < 0 || now < nebulaAt) {
      nebulaAt = now;
      gl.bindFramebuffer(gl.FRAMEBUFFER, nebulaOut.f);
      gl.viewport(0, 0, nebulaOut.w, nebulaOut.h);
      gl.disable(gl.BLEND);
      view = [1, 1];
      use(nebula);
      gl.bindTexture(gl.TEXTURE_2D, nebulaTex.t);
      gl.uniform1f(nebula.u('t'), reduced ? 20 : s.sky + 20);
      gl.uniform1f(nebula.u('r'), sky.w / sky.h);
      gl.uniform1f(nebula.u('g'), reduced ? 0.1 : 0.06 + 0.24 * s.swell);
      gl.uniform1f(nebula.u('d'), shift);
      quad(nebula, 0, 0, 1, 1);
    }

    // ---- 線と輪（重なる所が明るくなるよう、別の面に足し合わせてから重ねる）
    const showLine = lineAlpha >= 0.01;
    if (showLine) {
      const k = Math.min(1, 2 / px); // 2倍を超える細かさは要らない
      const w = Math.round(bw * k);
      const h = Math.round(bh * k);
      if (!lineOut || lineOut.w !== w || lineOut.h !== h) {
        if (lineOut) {
          gl.deleteFramebuffer(lineOut.f);
          gl.deleteTexture(lineOut.t);
        }
        lineOut = target(w, h);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, lineOut.f);
      gl.viewport(0, 0, w, h);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      view = [L.W, L.H];
      use(line);
      const amp = L.waveHeight * (reduced ? 1 : 0.9 + 0.2 * s.swell) * mix(0.12, 1, line0) * mix(1, 0.17, calm);
      const twist = L.twist * (1 + 1.5 * smooth(spinX, 0.04, 0.24));
      const set = (n: string, v: number) => gl.uniform1f(line.u(n), v);
      gl.uniform2f(line.u('uC'), L.W / 2, y);
      set('uM', close); set('uT', T); set('uR', R); set('uAmp', amp); set('uCalm', 1 - calm * 0.8);
      set('uTw', twist); set('uRot', rot); set('uScale', w / L.W);
      const mesh = (m: typeof band) => {
        gl.bindBuffer(gl.ARRAY_BUFFER, m.v);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, m.i);
        gl.enableVertexAttribArray(line.a);
        gl.vertexAttribPointer(line.a, 3, gl.FLOAT, false, 0, 0);
        gl.drawElements(gl.TRIANGLES, m.n, gl.UNSIGNED_SHORT, 0);
      };
      const A = Math.min(1, lineAlpha);
      set('uW', 0.8); set('uBold', 1.625); set('uFrom', 0); set('uLen', 1); set('uLight', 0);
      set('uAlpha', lineAlpha * 0.42);
      mesh(band);
      // 輪を一周する光
      const orbit = reduced ? 0 : (s.ring - TIME.orbit[0]) / TIME.orbit[1];
      if (orbit > 0 && orbit < 1) {
        const head = ease(orbit) * 1.12;
        const on = Math.sqrt(Math.max(0, Math.sin(Math.min(1, orbit * 1.02) * Math.PI)));
        set('uLight', 1); set('uBold', 1);
        // 尾から頭へ細い線が明るくなり、先はすぼまる。まん中の線が少し先を行く
        set('uFrom', head - 0.17); set('uLen', 0.17); set('uW', 1.9); set('uAlpha', A * 1.15 * on);
        mesh(tail);
        // 光の頭の位置（輪のまん中の線の上）
        const a = (clamp(head) - 0.5) * TAU;
        const r = R + twist * 0.07 * Math.sin(2 * a - T * 0.3);
        use(glow);
        gl.uniform1f(glow.u('uAlpha'), A * Math.sqrt(Math.sin(orbit * Math.PI)));
        quad(glow, L.W / 2 + r * Math.sin(a) - 26, y - R + r * Math.cos(a) - 26, 52, 52);
      }
    }

    // ---- 画面へ重ねる
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, bw, bh);
    gl.disable(gl.BLEND);
    view = [L.W, L.H];
    const z = Math.max(L.W / sky.w, L.H / sky.h);
    const sw = sky.w * z;
    const sh = sky.h * z;
    const sx = (L.W - sw) / 2;
    const sy = (L.H - sh) / 2;
    picture(nebulaOut.t, sx, sy, sw, sh, true);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    // ロゴに重なる星は、字の点に見えるので弱める
    const calmLogo = { cx: L.W / 2, cy: L.cy, rx: L.logoWidth * 0.8, ry: L.logoWidth * LOGO.aspect * 1.5, k: 0.92 * smooth(s.ring, 0.2, 1.1) * leave3 };
    picture(starsA.t, sx - shift * 5 * z, sy, sw, sh, false, calmLogo);
    picture(starsB.t, sx - shift * 12 * z, sy, sw, sh, false, calmLogo);
    if (showLine) picture(lineOut!.t, 0, 0, L.W, L.H, true);

    const icon = swap * leave3 * smooth(p, 1.6, 1.9);
    if (icon > 0.004) {
      const d = L.Ro * 2 * RING.boxRatio * (reduced ? 1 : 1 + 0.035 * Math.sin(Math.PI * smooth(spinX, 0.05, 0.5)));
      use(ring);
      gl.bindTexture(gl.TEXTURE_2D, ringTex.t);
      gl.uniform1f(ring.u('uAlpha'), icon);
      gl.uniform1f(ring.u('uRot'), rot % TAU);
      gl.uniform1f(ring.u('uOm'), omega);
      gl.uniform1f(ring.u('uN'), clamp(Math.ceil(Math.abs(omega) / 0.014), 1, 20));
      quad(ring, L.W / 2 - d / 2, L.cy - d / 2, d, d);
    }

    // ---- ロゴ：左から一字ずつ灯り、広い字間が締まる
    if (p > 1.5 && leave3 > 0) {
      const lw = L.logoWidth;
      const lh = lw * LOGO.aspect;
      use(logo);
      gl.bindTexture(gl.TEXTURE_2D, logoTex.t);
      for (const [a, b] of LOGO.letters) {
        const c = (a + b) / 2 - 0.5;
        const from = TIME.logo.from + (c + 0.5) * TIME.logo.spread;
        const k = reduced ? smooth(s.ring, 0, 0.8) : smooth(s.ring, from, from + TIME.logo.each);
        if (k <= 0) continue;
        gl.uniform1f(logo.u('uAlpha'), k * leave3);
        gl.uniform4f(logo.u('uSrc'), a, 0, b - a, 1);
        quad(logo, L.W / 2 + (a - 0.5) * lw + (reduced ? 0 : c * (1 - k) * 0.085 * lw), L.cy - lh / 2, (b - a) * lw, lh);
      }
    }
    gl.flush();
    gl.endFrameEXP();
  }
  return { draw };
}
export type Scene = NonNullable<Awaited<ReturnType<typeof createScene>>>;
