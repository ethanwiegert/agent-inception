export const MAX_PUSHERS = 32;

export const F = {
  viewProj: 0,
  invViewProj: 16,
  lightViewProj: 32,
  cameraPos: 48,
  sunDir: 52,
  sunColor: 56,
  skyZenith: 60,
  skyHorizon: 64,
  groundAmbient: 68,
  grassBase: 72,
  grassTip: 76,
  grass: 80,
  grassCenter: 84,
  wind: 88,
  grade: 92,
  extra: 96,
  sunPos: 100,
  moonDir: 104,
  weather: 108,
  depthParams: 112,
  pushers: 116,
  lightViewProj1: 244,
  lookParams: 260,
  qualityParams: 264,
  lightOrigin: 268,
  weather2: 272,
  size: 276,
} as const;

export const frameWgsl = `
struct Frame {
  viewProj: mat4x4f,
  invViewProj: mat4x4f,
  lightViewProj: mat4x4f,
  cameraPos: vec4f,
  sunDir: vec4f,
  sunColor: vec4f,
  skyZenith: vec4f,
  skyHorizon: vec4f,
  groundAmbient: vec4f,
  grassBase: vec4f,
  grassTip: vec4f,
  grass: vec4f,
  grassCenter: vec4f,
  wind: vec4f,
  grade: vec4f,
  extra: vec4f,
  sunPos: vec4f,
  moonDir: vec4f,
  weather: vec4f,
  depthParams: vec4f,
  pushers: array<vec4f, ${MAX_PUSHERS}>,
  lightViewProj1: mat4x4f,
  lookParams: vec4f,
  qualityParams: vec4f,
  lightOrigin: vec4f,
  weather2: vec4f,
};
@group(0) @binding(0) var<uniform> frame: Frame;
`;

export const commonWgsl = `
const CLOUD_HEIGHT = 260.0;

fn linearDepth(d: f32) -> f32 {
  let n = frame.depthParams.x;
  let f = frame.depthParams.y;
  return n * f / (f - d * (f - n));
}

fn worldAt(pixel: vec2f, d: f32) -> vec3f {
  let ndc = vec4f(
    pixel.x * frame.depthParams.z * 2.0 - 1.0,
    1.0 - pixel.y * frame.depthParams.w * 2.0,
    d,
    1.0,
  );
  let w = frame.invViewProj * ndc;
  return w.xyz / w.w;
}

fn hash21(p: vec2f) -> f32 {
  var q = fract(p * vec2f(123.34, 456.21));
  q += dot(q, q + 45.32);
  return fract(q.x * q.y);
}

fn valueNoise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let a = hash21(i);
  let b = hash21(i + vec2f(1.0, 0.0));
  let c = hash21(i + vec2f(0.0, 1.0));
  let d = hash21(i + vec2f(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

fn fbm(p: vec2f) -> f32 {
  return valueNoise(p) * 0.55 + valueNoise(p * 2.03 + 17.1) * 0.3 + valueNoise(p * 4.1 + 41.7) * 0.15;
}

fn meadowColor(base: vec3f, xz: vec2f) -> vec3f {
  let t = valueNoise(xz * 0.045) * 0.7 + valueNoise(xz * 0.17) * 0.3;
  let dry = base * vec3f(1.3, 1.12, 0.6);
  let lush = base * vec3f(0.82, 1.04, 0.9);
  var color = mix(lush, dry, smoothstep(0.35, 0.85, t));
  let region = valueNoise(xz * 0.006 + vec2f(frame.qualityParams.z * 0.173, frame.qualityParams.z * 0.311));
  let cool = base * vec3f(0.72, 0.95, 1.02);
  let warm = base * vec3f(1.18, 1.08, 0.72);
  color = mix(color, mix(cool, warm, smoothstep(0.62, 0.9, region)), 0.22);
  return color;
}

fn cloudDensity(xz: vec2f) -> f32 {
  let drift = frame.wind.xy * frame.cameraPos.w * frame.weather.y;
  let n = fbm((xz + drift) * 0.0045);
  let lo = 0.95 - frame.weather.x;
  return smoothstep(lo - 0.03, lo + 0.2, n);
}

fn cloudShape(xz: vec2f) -> vec2f {
  let drift = frame.wind.xy * frame.cameraPos.w * frame.weather.y;
  let q = (xz + drift) * 0.0045;
  let fine = valueNoise(q * 6.1 + vec2f(3.7, 9.2)) * 0.6 + valueNoise(q * 13.7 + vec2f(21.3, 4.4)) * 0.4;
  let lo = 0.95 - frame.weather.x;
  return vec2f(smoothstep(lo - 0.03, lo + 0.13, fbm(q) + (fine - 0.5) * 0.14), fine);
}

fn cloudLight(world: vec3f) -> f32 {
  let l = frame.sunDir.xyz;
  let t = (CLOUD_HEIGHT - world.y) / max(l.y, 0.08);
  return 1.0 - 0.6 * cloudDensity(world.xz + l.xz * t);
}

fn skyColor(dir: vec3f) -> vec3f {
  let up = clamp(dir.y, -1.0, 1.0);
  let h = pow(1.0 - max(up, 0.0), 5.0);
  var c = mix(frame.skyZenith.rgb * 0.8, frame.skyHorizon.rgb * 1.12, h);
  c = mix(c, frame.skyHorizon.rgb * 0.8, smoothstep(0.0, -0.3, up));
  let twilight = clamp(1.0 - abs(frame.sunPos.y) / 0.25, 0.0, 1.0);
  let flat = vec2f(dir.x, dir.z);
  let sunFlat = vec2f(frame.sunPos.x, frame.sunPos.z);
  let azim = dot(flat, sunFlat) / max(length(flat) * length(sunFlat), 1e-4);
  let toward = azim * 0.5 + 0.5;
  let band = exp(-max(up, 0.0) * 9.0) * twilight * (0.25 + 0.75 * toward * toward);
  c += vec3f(1.0, 0.42, 0.14) * band * 0.55 / frame.skyZenith.w;
  let away = clamp(-azim, 0.0, 1.0) * twilight;
  let belt = exp(-max(up, 0.0) * 8.0) * away;
  c += vec3f(0.4, 0.13, 0.16) * belt * 0.45 / frame.skyZenith.w;
  c = mix(c, vec3f(0.15, 0.19, 0.28), belt * smoothstep(0.14, 0.0, up) * 0.55);
  let s = max(dot(dir, frame.sunPos.xyz), 0.0);
  let glow = mix(vec3f(1.0, 0.55, 0.25), vec3f(1.0, 0.9, 0.75), clamp(frame.sunPos.y * 3.0, 0.0, 1.0));
  c += glow * frame.sunPos.w * (pow(s, 6.0) * 0.18 + pow(s, 48.0) * 0.5) / frame.skyZenith.w;
  let m = max(dot(dir, frame.moonDir.xyz), 0.0);
  c += vec3f(0.55, 0.65, 1.0) * frame.moonDir.w * pow(m, 24.0) * 0.08;
  return c;
}
`;

export const lightingWgsl = commonWgsl + `
@group(0) @binding(1) var shadowMap: texture_depth_2d_array;
@group(0) @binding(2) var shadowSampler: sampler_comparison;
@group(0) @binding(3) var lightField: texture_3d<f32>;
@group(0) @binding(4) var lightSampler: sampler;
@group(0) @binding(5) var fieldmap: texture_2d<f32>;
@group(0) @binding(6) var fieldmapSampler: sampler;

fn fieldAt(xz: vec2f) -> vec2f {
  return textureSampleLevel(fieldmap, fieldmapSampler, xz / frame.grassCenter.zw, 0.0).rg;
}

fn pusherShade(xz: vec2f) -> f32 {
  var dark = 0.0;
  for (var i = 0; i < ${MAX_PUSHERS}; i++) {
    let p = frame.pushers[i];
    if (p.w <= 0.0) { break; }
    let d = distance(xz, p.xz) / p.w;
    dark += max(0.0, 1.0 - d * d);
  }
  return min(dark, 1.0);
}

const LAMP_INTENSITY = 2.2;
const EMISSIVE = 1.2;

fn selfLit(c: vec3f) -> vec3f {
  return c / mix(1.0, frame.skyZenith.w, 0.7);
}

fn sampleLampField(p: vec3f, flickerXZ: vec2f) -> vec3f {
  if (frame.extra.w <= 0.0) { return vec3f(0.0); }
  let local = (p.xz - frame.lightOrigin.xy) * frame.lightOrigin.zw;
  if (local.x < 0.0 || local.y < 0.0 || local.x >= 1.0 || local.y >= 1.0) { return vec3f(0.0); }
  let size = vec3f(textureDimensions(lightField));
  let s = textureSampleLevel(
    lightField,
    lightSampler,
    vec3f(local.x, clamp(p.y / size.y, 0.0, 1.0), local.y),
    0.0,
  );
  let t = frame.cameraPos.w;
  let flicker = 1.0 + s.a * ((valueNoise(flickerXZ * 0.9 + vec2f(t * 6.0, t * 2.3)) - 0.5) * 0.7);
  return s.rgb * s.rgb * LAMP_INTENSITY * flicker / mix(1.0, frame.skyZenith.w, 0.6);
}

fn lampLight(world: vec3f, n: vec3f) -> vec3f {
  return sampleLampField(world + n * 0.45, world.xz);
}

const POISSON = array<vec2f, 8>(
  vec2f(-0.326, -0.406), vec2f(-0.840, -0.074), vec2f(-0.696, 0.457), vec2f(-0.203, 0.621),
  vec2f(0.962, -0.195), vec2f(0.473, -0.480), vec2f(0.519, 0.767), vec2f(0.185, -0.893),
);

fn shadowWide(world: vec3f, n: vec3f) -> f32 {
  if (frame.qualityParams.y < 0.5) { return 1.0; }
  let p = frame.lightViewProj1 * vec4f(world + n * 0.2, 1.0);
  let ndc = p.xyz / p.w;
  let uv = ndc.xy * vec2f(0.5, -0.5) + 0.5;
  let inside = all(uv > vec2f(0.0)) && all(uv < vec2f(1.0)) && ndc.z < 1.0;
  if (!inside) { return 1.0; }
  let t = 1.5 / vec2f(textureDimensions(shadowMap).xy);
  let sum = textureSampleCompareLevel(shadowMap, shadowSampler, uv + vec2f(-t.x, -t.y), 1, ndc.z) +
    textureSampleCompareLevel(shadowMap, shadowSampler, uv + vec2f(t.x, -t.y), 1, ndc.z) +
    textureSampleCompareLevel(shadowMap, shadowSampler, uv + vec2f(-t.x, t.y), 1, ndc.z) +
    textureSampleCompareLevel(shadowMap, shadowSampler, uv + vec2f(t.x, t.y), 1, ndc.z);
  let rim = smoothstep(0.86, 0.98, max(abs(ndc.x), abs(ndc.y)));
  return mix(sum * 0.25, 1.0, rim);
}

fn shadowAt(world: vec3f, n: vec3f) -> f32 {
  if (frame.qualityParams.x < 0.5) { return shadowFast(world + n * 0.05); }
  let p = frame.lightViewProj * vec4f(world + n * 0.05, 1.0);
  let ndc = p.xyz / p.w;
  let uv = ndc.xy * vec2f(0.5, -0.5) + 0.5;
  let m = smoothstep(0.9, 1.0, max(abs(ndc.x), abs(ndc.y)));
  var s = 1.0;
  if (m < 1.0 && ndc.z < 1.0) {
    let texel = 1.8 / vec2f(textureDimensions(shadowMap).xy);
    let a = hash21(floor(world.xz * 37.0) + world.y) * 6.2831853;
    let rot = mat2x2f(cos(a), sin(a), -sin(a), cos(a));
    var sum = 0.0;
    for (var i = 0; i < 8; i++) {
      sum += textureSampleCompareLevel(
        shadowMap, shadowSampler, uv + rot * POISSON[i] * texel, 0, ndc.z);
    }
    s = sum * 0.125;
  }
  if (m > 0.0) { s = mix(s, shadowWide(world, n), m); }
  return s;
}

fn shadowFast(world: vec3f) -> f32 {
  let p = frame.lightViewProj * vec4f(world, 1.0);
  let ndc = p.xyz / p.w;
  let uv = ndc.xy * vec2f(0.5, -0.5) + 0.5;
  let m = smoothstep(0.9, 1.0, max(abs(ndc.x), abs(ndc.y)));
  var s = 1.0;
  if (m < 1.0 && ndc.z < 1.0) {
    let t = 1.2 / vec2f(textureDimensions(shadowMap).xy);
    let sum =
      textureSampleCompareLevel(shadowMap, shadowSampler, uv + vec2f(-t.x, -t.y * 0.5), 0, ndc.z) +
      textureSampleCompareLevel(shadowMap, shadowSampler, uv + vec2f(t.x * 0.5, -t.y), 0, ndc.z) +
      textureSampleCompareLevel(shadowMap, shadowSampler, uv + vec2f(t.x, t.y * 0.5), 0, ndc.z) +
      textureSampleCompareLevel(shadowMap, shadowSampler, uv + vec2f(-t.x * 0.5, t.y), 0, ndc.z);
    s = sum * 0.25;
  }
  if (m > 0.0) { s = mix(s, shadowWide(world, vec3f(0.0, 1.0, 0.0)), m); }
  return s;
}

fn shadowPoint(world: vec3f) -> f32 {
  let p = frame.lightViewProj * vec4f(world, 1.0);
  let ndc = p.xyz / p.w;
  let uv = ndc.xy * vec2f(0.5, -0.5) + 0.5;
  let m = smoothstep(0.86, 0.98, max(abs(ndc.x), abs(ndc.y)));
  var s = 1.0;
  if (m < 1.0 && ndc.z < 1.0) {
    s = textureSampleCompareLevel(shadowMap, shadowSampler, uv, 0, ndc.z);
  }
  if (m <= 0.0) { return s; }
  var farS = 1.0;
  if (frame.qualityParams.y >= 0.5) {
    let p1 = frame.lightViewProj1 * vec4f(world, 1.0);
    let ndc1 = p1.xyz / p1.w;
    let uv1 = ndc1.xy * vec2f(0.5, -0.5) + 0.5;
    let rim1 = smoothstep(0.86, 0.98, max(abs(ndc1.x), abs(ndc1.y)));
    if (rim1 < 1.0 && ndc1.z < 1.0) {
      farS = mix(textureSampleCompareLevel(shadowMap, shadowSampler, uv1, 1, ndc1.z), 1.0, rim1);
    }
  }
  return mix(s, farS, m);
}

fn keyLight(world: vec3f, n: vec3f) -> f32 {
  return shadowAt(world, n) * cloudLight(world);
}

fn keyLightFast(world: vec3f) -> f32 {
  return shadowFast(world) * cloudLight(world);
}

fn shadeWith(albedo: vec3f, n: vec3f, light: f32, ao: f32, wrap: f32) -> vec3f {
  let l = frame.sunDir.xyz;
  let ndl = clamp((dot(n, l) + wrap) / (1.0 + wrap), 0.0, 1.0);
  let direct = frame.sunColor.rgb * frame.sunDir.w * ndl * light;
  let hemi = mix(frame.groundAmbient.rgb, frame.skyZenith.rgb, n.y * 0.5 + 0.5);
  return albedo * (direct + hemi * frame.sunColor.w * ao);
}

fn groundBounce(n: vec3f) -> vec3f {
  return frame.groundAmbient.rgb * frame.sunDir.w * 0.1 *
    clamp(0.6 - n.y, 0.0, 1.0) * (0.5 - 0.5 * dot(n, frame.sunDir.xyz));
}

fn shade(albedo: vec3f, n: vec3f, world: vec3f, ao: f32, wrap: f32) -> vec3f {
  return shadeWith(albedo, n, keyLight(world, n), ao, wrap) +
    albedo * (lampLight(world, n) + groundBounce(n)) * ao;
}

fn fog(color: vec3f, world: vec3f) -> vec3f {
  let v = world - frame.cameraPos.xyz;
  let len = length(v);
  let thin = mix(1.0, 0.45, clamp((world.y - frame.extra.z) / 90.0, 0.0, 1.0));
  var keep = exp(-max(len - 90.0, 0.0) * frame.skyHorizon.w * thin);
  if (frame.grassBase.w > 0.0) {
    let low = exp(-max(world.y - frame.extra.z - 1.5, 0.0) * 0.22);
    keep *= 1.0 - frame.grassBase.w * low * (1.0 - exp(-len * 0.009));
  }
  let dir = normalize(v);
  var scatter = skyColor(normalize(vec3f(dir.x, max(dir.y, 0.0), dir.z))) * 0.9;
  scatter += frame.sunColor.rgb * frame.sunDir.w * pow(max(dot(dir, frame.sunDir.xyz), 0.0), 5.0) * 0.12;
  return mix(scatter, color, keep);
}
`;
