// Tumpukan pasca-proses film: adegan HDR ber-MSAA -> depth of field -> bloom -> grade -> ACES.
//
// Catatan desain:
// - MSAA hanya dipakai target adegan. Buffer EffectComposer satu sampel tanpa depth,
//   jadi tiap pass layar penuh tidak ikut membayar resolve dan memori multisampel.
// - BokehPass bawaan tidak dipakai: ia menggambar ulang seluruh adegan untuk depth dan
//   mengumpulkan tetangga tanpa melihat kedalaman, sehingga bidak tajam berpendar ke
//   latar yang kabur. Pass DOF di sini memakai depth hasil resolve dan bobot "scatter as
//   gather", dijalankan setengah resolusi, lalu digabung dengan gambar tajam.
// - Semua seragam dihitung dari FrameState. Tidak ada state animasi yang menumpuk.

import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { FullScreenQuad, Pass } from "three/addons/postprocessing/Pass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import type { CameraPose, FxState } from "@/lib/cinema/types";
import type { QualityLevel } from "./contracts";

/** Pengali dari fx.bloom (normal 0.25, puncak 1.6) ke strength UnrealBloomPass. */
const BLOOM_SCALE = 0.34;
/** Ambang terang HDR: papan krem yang tersinari kunci tidak boleh ikut berpendar. */
const BLOOM_THRESHOLD = 1.25;
const BLOOM_KNEE = 0.9;
const BLOOM_RADIUS = 0.62;
/** Batas nilai HDR agar satu piksel liar tidak meledakkan bloom. */
const HDR_CEILING = 48;

const SAMPLES: Record<QualityLevel, number> = { high: 4, medium: 2, low: 0 };
const DOF_TAPS: Record<QualityLevel, number> = { high: 48, medium: 24, low: 0 };

const FULLSCREEN_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

/* -------------------------------------------------------------------------- */
/* Pass adegan                                                                */
/* -------------------------------------------------------------------------- */

/** Menggambar adegan ke target MSAA, lalu menyalinnya ke buffer composer sambil membersihkan NaN. */
class HdrScenePass extends Pass {
  readonly target: THREE.WebGLRenderTarget;
  private readonly material: THREE.ShaderMaterial;
  private readonly quad: FullScreenQuad;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.Camera,
    samples: number,
  ) {
    super();
    const depthTexture = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);
    depthTexture.minFilter = THREE.NearestFilter;
    depthTexture.magFilter = THREE.NearestFilter;
    depthTexture.name = "cinema.sceneDepth";
    this.target = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType,
      samples,
      depthBuffer: true,
      stencilBuffer: false,
      depthTexture,
    });
    this.target.texture.name = "cinema.sceneColor";
    this.material = new THREE.ShaderMaterial({
      name: "CinemaSceneCopy",
      uniforms: { tDiffuse: { value: this.target.texture } },
      vertexShader: FULLSCREEN_VERTEX,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        varying vec2 vUv;
        void main() {
          vec3 c = texture2D(tDiffuse, vUv).rgb;
          c = mix(c, vec3(0.0), vec3(isnan(c)));
          gl_FragColor = vec4(clamp(c, 0.0, ${HDR_CEILING.toFixed(1)}), 1.0);
        }`,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
    });
    this.quad = new FullScreenQuad(this.material);
  }

  setSamples(samples: number): void {
    if (this.target.samples === samples) return;
    this.target.dispose();
    this.target.samples = samples;
  }

  override setSize(width: number, height: number): void {
    this.target.setSize(width, height);
  }

  override render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget): void {
    renderer.setRenderTarget(this.target);
    renderer.render(this.scene, this.camera);
    renderer.setRenderTarget(writeBuffer);
    this.quad.render(renderer);
  }

  override dispose(): void {
    this.target.dispose();
    this.material.dispose();
  }
}

/* -------------------------------------------------------------------------- */
/* Depth of field                                                             */
/* -------------------------------------------------------------------------- */

const COC_CHUNK = /* glsl */ `
uniform sampler2D tDepth;
uniform float uNear;
uniform float uFar;
uniform float uFocus;
uniform float uCocScale;
uniform float uMaxCoc;
uniform float uSharpNear;

// CoC bertanda dalam piksel setengah resolusi: negatif di depan bidang fokus.
float signedCoc(vec2 uv) {
  float depth = texture2D(tDepth, uv).r;
  float distance = (uNear * uFar) / (uFar - (uFar - uNear) * depth);
  if (distance < uSharpNear) return 0.0;
  float coc = (distance - uFocus) / max(distance, 0.001) * uCocScale;
  return clamp(coc, -uMaxCoc, uMaxCoc);
}`;

function makeGatherFragment(taps: number): string {
  return /* glsl */ `
    uniform sampler2D tCoc;
    uniform vec2 uTexel;
    uniform float uMaxCoc;
    varying vec2 vUv;

    const int TAPS = ${taps};
    const mat2 GOLDEN = mat2(-0.73736882, 0.67549029, -0.67549029, -0.73736882);

    void main() {
      vec4 center = texture2D(tCoc, vUv);
      float centerCoc = abs(center.a);
      vec3 sum = center.rgb;
      float total = 1.0;
      float spill = 0.0;
      // Rotasi per piksel mengubah pola titik menjadi derau halus. Murni dari posisi layar.
      float angle = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.2831853;
      vec2 dir = vec2(cos(angle), sin(angle));
      float step = uMaxCoc / sqrt(float(TAPS));
      for (int i = 0; i < TAPS; i++) {
        dir = GOLDEN * dir;
        float radius = sqrt((float(i) + 0.5) / float(TAPS)) * uMaxCoc;
        vec4 s = texture2D(tCoc, vUv + dir * radius * uTexel);
        float sampleCoc = abs(s.a);
        // Sampel di belakang piksel ini tidak boleh berpendar menimpa objek yang lebih tajam.
        if (s.a > center.a) sampleCoc = min(sampleCoc, centerCoc * 2.0);
        float weight = smoothstep(radius - step, radius + step * 0.5, sampleCoc);
        sum += mix(sum / total, s.rgb, weight);
        total += 1.0;
        if (s.a < center.a - 0.5) spill += weight;
      }
      gl_FragColor = vec4(sum / total, clamp(spill / float(TAPS) * 3.0, 0.0, 1.0));
    }`;
}

/** Depth of field setengah resolusi dengan bobot scatter-as-gather. */
class CinemaDofPass extends Pass {
  private readonly cocTarget: THREE.WebGLRenderTarget;
  private readonly blurTarget: THREE.WebGLRenderTarget;
  private readonly cocUniforms: Record<string, THREE.IUniform>;
  private readonly prefilter: THREE.ShaderMaterial;
  private gather: THREE.ShaderMaterial;
  private readonly composite: THREE.ShaderMaterial;
  private readonly quad: FullScreenQuad;
  private height = 1;
  private aperture = 0;

  constructor(depthTexture: THREE.DepthTexture, taps: number) {
    super();
    const options = { type: THREE.HalfFloatType, depthBuffer: false, stencilBuffer: false };
    this.cocTarget = new THREE.WebGLRenderTarget(1, 1, options);
    this.blurTarget = new THREE.WebGLRenderTarget(1, 1, options);
    this.cocTarget.texture.name = "cinema.dofCoc";
    this.blurTarget.texture.name = "cinema.dofBlur";

    this.cocUniforms = {
      tDepth: { value: depthTexture },
      uNear: { value: 0.1 },
      uFar: { value: 100 },
      uFocus: { value: 5 },
      uCocScale: { value: 0 },
      uMaxCoc: { value: 1 },
      uSharpNear: { value: 0 },
    };

    this.prefilter = new THREE.ShaderMaterial({
      name: "CinemaDofPrefilter",
      uniforms: { ...this.cocUniforms, tColor: { value: null } },
      vertexShader: FULLSCREEN_VERTEX,
      fragmentShader: /* glsl */ `
        uniform sampler2D tColor;
        varying vec2 vUv;
        ${COC_CHUNK}
        void main() {
          gl_FragColor = vec4(texture2D(tColor, vUv).rgb, signedCoc(vUv));
        }`,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
    });

    this.gather = this.makeGather(taps);

    this.composite = new THREE.ShaderMaterial({
      name: "CinemaDofComposite",
      uniforms: {
        ...this.cocUniforms,
        tColor: { value: null },
        tBlur: { value: this.blurTarget.texture },
      },
      vertexShader: FULLSCREEN_VERTEX,
      fragmentShader: /* glsl */ `
        uniform sampler2D tColor;
        uniform sampler2D tBlur;
        varying vec2 vUv;
        ${COC_CHUNK}
        void main() {
          vec3 sharp = texture2D(tColor, vUv).rgb;
          vec4 blur = texture2D(tBlur, vUv);
          float coc = abs(signedCoc(vUv));
          float amount = max(smoothstep(0.6, 2.0, coc), blur.a);
          gl_FragColor = vec4(mix(sharp, blur.rgb, amount), 1.0);
        }`,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
    });

    this.quad = new FullScreenQuad(this.prefilter);
  }

  private makeGather(taps: number): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      name: "CinemaDofGather",
      uniforms: {
        tCoc: { value: this.cocTarget.texture },
        uTexel: { value: new THREE.Vector2(1, 1) },
        uMaxCoc: this.cocUniforms.uMaxCoc,
      },
      vertexShader: FULLSCREEN_VERTEX,
      fragmentShader: makeGatherFragment(taps),
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
    });
  }

  setTaps(taps: number): void {
    const uniforms = this.gather.uniforms;
    this.gather.dispose();
    this.gather = this.makeGather(taps);
    this.gather.uniforms.uTexel.value.copy(uniforms.uTexel.value);
  }

  /** Terapkan fokus kamera. noBlurNear: jarak di bawahnya selalu tajam (huruf judul). */
  configure(camera: THREE.PerspectiveCamera, focus: number, aperture: number, noBlurNear: number): void {
    this.aperture = aperture;
    const u = this.cocUniforms;
    u.uNear.value = camera.near;
    u.uFar.value = camera.far;
    u.uFocus.value = Math.max(focus, 0.05);
    u.uSharpNear.value = noBlurNear;
    // Dalam piksel setengah resolusi, sebanding tinggi gambar agar sama di semua DPR.
    const halfHeight = this.height / 2;
    u.uCocScale.value = aperture * halfHeight * 0.05;
    u.uMaxCoc.value = Math.max(1.5, Math.min(aperture * 1.6, 1) * halfHeight * 0.022);
  }

  override setSize(width: number, height: number): void {
    const w = Math.max(1, Math.round(width / 2));
    const h = Math.max(1, Math.round(height / 2));
    this.height = height;
    this.cocTarget.setSize(w, h);
    this.blurTarget.setSize(w, h);
    this.gather.uniforms.uTexel.value.set(1 / w, 1 / h);
  }

  override render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
  ): void {
    this.prefilter.uniforms.tColor.value = readBuffer.texture;
    this.quad.material = this.prefilter;
    renderer.setRenderTarget(this.cocTarget);
    this.quad.render(renderer);

    this.quad.material = this.gather;
    renderer.setRenderTarget(this.blurTarget);
    this.quad.render(renderer);

    this.composite.uniforms.tColor.value = readBuffer.texture;
    this.quad.material = this.composite;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.quad.render(renderer);
  }

  override dispose(): void {
    this.cocTarget.dispose();
    this.blurTarget.dispose();
    this.prefilter.dispose();
    this.gather.dispose();
    this.composite.dispose();
  }
}

/* -------------------------------------------------------------------------- */
/* Grade                                                                      */
/* -------------------------------------------------------------------------- */

const GRADE_FRAGMENT = /* glsl */ `
uniform sampler2D tDiffuse;
uniform float uExposure;
uniform float uChroma;
uniform float uVignette;
uniform float uDesaturate;
uniform float uGrain;
uniform float uFlash;
uniform float uFade;
uniform float uSeed;
uniform float uAspect;
varying vec2 vUv;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  vec2 centered = vUv - 0.5;
  vec2 round = centered * vec2(min(uAspect, 1.6), 1.0);
  float radius2 = dot(round, round);

  // Aberasi kromatik radial: lemah di tengah, kuat di tepi.
  vec3 color;
  if (uChroma > 0.001) {
    vec2 offset = centered * (0.004 + radius2 * 0.05) * uChroma;
    color.r = texture2D(tDiffuse, vUv + offset).r;
    color.g = texture2D(tDiffuse, vUv).g;
    color.b = texture2D(tDiffuse, vUv - offset).b;
  } else {
    color = texture2D(tDiffuse, vUv).rgb;
  }

  color *= uExposure;

  // Dunia terkuras warnanya, tetapi merah dan emas yang menyala HDR tetap berwarna.
  if (uDesaturate > 0.001) {
    float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
    float top = max(color.r, max(color.g, color.b));
    float saturation = (top - min(color.r, min(color.g, color.b))) / max(top, 0.0001);
    float warm = smoothstep(0.02, 0.2, (color.r - color.b) / max(top, 0.0001));
    float hot = smoothstep(0.42, 1.25, top);
    float keep = warm * hot * smoothstep(0.2, 0.55, saturation);
    vec3 drained = vec3(luma) * vec3(0.93, 1.0, 1.05);
    color = mix(color, drained, uDesaturate * (1.0 - keep));
  }

  // Kilat emas: mengangkat gambar lalu menambah cahaya, agar bentuk adegan tetap terbaca.
  if (uFlash > 0.001) {
    color = color * (1.0 + uFlash * 1.6) + vec3(1.0, 0.8, 0.52) * uFlash * uFlash * 2.4;
  }

  float vignette = smoothstep(0.1, 0.72, radius2 * 2.2);
  color *= 1.0 - uVignette * vignette * 0.92;

  color *= 1.0 - uFade;

  // Butir film per 1/24 detik, deterministik dari t. Sedikit aditif untuk meredam banding di void.
  float noise = hash12(gl_FragCoord.xy + vec2(uSeed * 37.0, uSeed * 17.0)) - 0.5;
  float luma2 = dot(color, vec3(0.2126, 0.7152, 0.0722));
  color *= 1.0 + noise * uGrain * 0.42 * (1.0 - smoothstep(0.4, 2.2, luma2));
  color += noise * (0.0007 + 0.0022 * uGrain);

  gl_FragColor = vec4(max(color, 0.0), 1.0);
}`;

class GradePass extends Pass {
  readonly uniforms: Record<string, THREE.IUniform>;
  private readonly material: THREE.ShaderMaterial;
  private readonly quad: FullScreenQuad;

  constructor() {
    super();
    this.uniforms = {
      tDiffuse: { value: null },
      uExposure: { value: 1 },
      uChroma: { value: 0 },
      uVignette: { value: 0 },
      uDesaturate: { value: 0 },
      uGrain: { value: 0 },
      uFlash: { value: 0 },
      uFade: { value: 0 },
      uSeed: { value: 0 },
      uAspect: { value: 1.6 },
    };
    this.material = new THREE.ShaderMaterial({
      name: "CinemaGrade",
      uniforms: this.uniforms,
      vertexShader: FULLSCREEN_VERTEX,
      fragmentShader: GRADE_FRAGMENT,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
    });
    this.quad = new FullScreenQuad(this.material);
  }

  override render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
  ): void {
    this.uniforms.tDiffuse.value = readBuffer.texture;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.quad.render(renderer);
  }

  override dispose(): void {
    this.material.dispose();
  }
}

/* -------------------------------------------------------------------------- */
/* Tumpukan                                                                   */
/* -------------------------------------------------------------------------- */

export interface PostStack {
  /** Ukuran CSS dan pixel ratio efektif. */
  setSize(width: number, height: number, pixelRatio: number): void;
  setQuality(quality: QualityLevel): void;
  /** Terapkan satu frame. focus sudah dikompensasi untuk viewport sempit. */
  update(
    t: number,
    fx: FxState,
    pose: CameraPose,
    camera: THREE.PerspectiveCamera,
    focus: number,
    noBlurNear: number,
  ): void;
  render(): void;
  /** Target adegan, untuk kompilasi shader awal dengan state target yang benar. */
  readonly sceneTarget: THREE.WebGLRenderTarget;
  dispose(): void;
}

export function createPost(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  quality: QualityLevel,
): PostStack {
  const gl = renderer.getContext() as WebGL2RenderingContext;
  // Tidak semua GPU bisa MSAA pada RGBA16F; batasi sesuai format, bukan batas umum.
  const formatSamples = gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA16F, gl.SAMPLES) as Int32Array | null;
  const maxSamples = formatSamples && formatSamples.length > 0 ? formatSamples[0] : 0;
  const clampSamples = (level: QualityLevel): number => Math.min(SAMPLES[level], maxSamples);

  const buffer = new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType,
    depthBuffer: false,
    stencilBuffer: false,
  });
  buffer.texture.name = "cinema.composer";
  const composer = new EffectComposer(renderer, buffer);

  const scenePass = new HdrScenePass(scene, camera, clampSamples(quality));
  const dof = new CinemaDofPass(scenePass.target.depthTexture as THREE.DepthTexture, Math.max(DOF_TAPS[quality], 24));
  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.1, BLOOM_RADIUS, BLOOM_THRESHOLD);
  (bloom.highPassUniforms as Record<string, THREE.IUniform>).smoothWidth.value = BLOOM_KNEE;
  const grade = new GradePass();
  const output = new OutputPass();

  composer.addPass(scenePass);
  composer.addPass(dof);
  composer.addPass(bloom);
  composer.addPass(grade);
  composer.addPass(output);

  let level = quality;
  let cssWidth = 1;
  let cssHeight = 1;

  return {
    sceneTarget: scenePass.target,

    setSize(width, height, pixelRatio) {
      cssWidth = width;
      cssHeight = height;
      composer.setPixelRatio(pixelRatio);
      composer.setSize(width, height);
      grade.uniforms.uAspect.value = width / Math.max(height, 1);
    },

    setQuality(next) {
      if (next === level) return;
      level = next;
      scenePass.setSamples(clampSamples(next));
      if (DOF_TAPS[next] > 0) dof.setTaps(DOF_TAPS[next]);
      composer.setSize(cssWidth, cssHeight);
    },

    update(t, fx, pose, cam, focus, noBlurNear) {
      const dofOn = pose.aperture > 0.002 && DOF_TAPS[level] > 0;
      dof.enabled = dofOn;
      // Depth hanya perlu di-resolve saat DOF aktif; shot lebar tidak membayarnya.
      scenePass.target.resolveDepthBuffer = dofOn;
      if (dofOn) dof.configure(cam, focus, pose.aperture, noBlurNear);

      const strength = Math.max(0, fx.bloom) * BLOOM_SCALE;
      bloom.enabled = strength > 0.001;
      bloom.strength = strength;

      const u = grade.uniforms;
      u.uExposure.value = fx.exposure;
      u.uChroma.value = fx.chroma;
      u.uVignette.value = fx.vignette;
      u.uDesaturate.value = fx.desaturate;
      u.uGrain.value = fx.grain;
      u.uFlash.value = fx.flash;
      u.uFade.value = fx.fade;
      u.uSeed.value = Math.floor(Math.max(t, 0) * 24) % 977;
    },

    render() {
      // deltaTime tidak dipakai pass mana pun; memberi 0 mencegah composer membaca jam.
      composer.render(0);
    },

    dispose() {
      scenePass.dispose();
      dof.dispose();
      bloom.dispose();
      grade.dispose();
      output.dispose();
      composer.dispose();
    },
  };
}
