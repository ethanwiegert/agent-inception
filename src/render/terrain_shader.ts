import { MAX_BLOCKS, Pattern } from "../sim/blocks.ts";
import { frameWgsl, lightingWgsl } from "./frame.ts";
import { materialWgsl } from "./materials.ts";
import { grassWeightWgsl } from "./surface.ts";

const P = Pattern;

export const terrainShader = frameWgsl + lightingWgsl + materialWgsl + grassWeightWgsl + `
@group(1) @binding(0) var<storage, read> chunkOrigins: array<vec4f>;
@group(1) @binding(1) var<storage, read> blockInfo: array<vec4f, ${MAX_BLOCKS}>;
@group(1) @binding(2) var surface: texture_2d<u32>;

fn isNaturalGround(b: u32) -> bool {
  return b == 1u || b == 2u || b == 6u || b == 7u || b == 8u;
}

fn isHorizontalFace(face: u32) -> bool {
  return face == 2u || face == 3u;
}

struct Vertex { pos: vec3f, normal: vec3f, face: u32, ao: f32, block: u32 };

fn unpack(v: u32, nrm: u32, chunk: u32) -> Vertex {
  let local = vec3f(f32(v & 63u), f32((v >> 6u) & 127u), f32((v >> 13u) & 63u));
  let aoLevels = array<f32, 4>(0.45, 0.65, 0.83, 1.0);
  return Vertex(
    chunkOrigins[chunk].xyz + local,
    unpack4x8snorm(nrm).xyz,
    (v >> 19u) & 7u,
    aoLevels[(v >> 22u) & 3u],
    v >> 24u,
  );
}

struct Out {
  @builtin(position) pos: vec4f,
  @location(0) world: vec3f,
  @location(1) normal: vec3f,
  @location(2) ao: f32,
  @location(3) @interpolate(flat) face: u32,
  @location(4) @interpolate(flat) block: u32,
};

@vertex fn vs(@location(0) packed: u32, @location(1) nrm: u32, @builtin(instance_index) chunk: u32) -> Out {
  let v = unpack(packed, nrm, chunk);
  return Out(frame.viewProj * vec4f(v.pos, 1.0), v.pos, v.normal, v.ao, v.face, v.block);
}

@vertex fn vsShadow(@location(0) packed: u32, @location(1) nrm: u32, @builtin(instance_index) chunk: u32) -> @builtin(position) vec4f {
  return frame.lightViewProj * vec4f(unpack(packed, nrm, chunk).pos, 1.0);
}

fn faceNormalXZ(face: u32) -> vec2f {
  let n = array<vec2f, 6>(
    vec2f(1.0, 0.0),
    vec2f(-1.0, 0.0),
    vec2f(0.0),
    vec2f(0.0),
    vec2f(0.0, 1.0),
    vec2f(0.0, -1.0),
  );
  return n[face];
}

fn faceUV(world: vec3f, face: u32) -> vec2f {
  if (face < 2u) { return world.zy; }
  if (face < 4u) { return world.xz; }
  return world.xy;
}

fn dirtTone(uv: vec2f) -> f32 {
  return (0.85 + 0.3 * valueNoise(uv * 4.0)) * (0.9 + 0.2 * valueNoise(uv * 13.0));
}

fn patternAlbedo(pattern: u32, base: vec3f, world: vec3f, face: u32, field: vec2f) -> vec3f {
  let uv = faceUV(world, face);
  let horizontal = isHorizontalFace(face);
  switch pattern {
    case ${P.grass}u: {
      let painterly = frame.lookParams.y;
      var green = meadowColor(frame.grassBase.rgb, world.xz) * mix(0.85, 0.96, painterly);
      let shoreLush = smoothstep(0.64, 0.52, field.y);
      green = mix(green, green * vec3f(0.82, 1.07, 0.9), shoreLush * 0.7);
      if (face == 2u) {
        let growth = valueNoise(world.xz * 0.28 + 11.3);
        let flow = valueNoise(world.xz * vec2f(0.32, 0.77) + growth * 1.8);
        let tip = meadowColor(frame.grassTip.rgb, world.xz);
        return mix(
          green * (0.83 + 0.16 * flow),
          tip * vec3f(0.9, 0.95, 0.86),
          0.14 + 0.5 * smoothstep(0.26, 0.78, growth * 0.7 + flow * 0.3),
        );
      }
      let outward = vec2i(faceNormalXZ(face));
      let c = vec2i(floor(world.xz - faceNormalXZ(face) * 0.5));
      let s = textureLoad(surface, c, 0);
      let n = textureLoad(surface, clamp(c + outward, vec2i(0), vec2i(textureDimensions(surface)) - 1), 0);
      if (i32(s.r) - i32(n.r) <= 1 && u32(floor(world.y)) == s.r) { return green * 0.92; }
      let wave = valueNoise(vec2f(uv.x * 3.2, floor(world.y) * 2.1)) * 0.65 +
        valueNoise(vec2f(uv.x * 7.5 + 3.1, floor(world.y) * 1.3)) * 0.35;
      let cutoff = mix(0.78 + 0.1 * hash21(floor(world.xz * 4.0 + world.y)), 0.66 + 0.16 * wave, painterly);
      let fringe = smoothstep(cutoff - 0.05 * painterly, cutoff + 0.02, fract(world.y));
      let row = floor(uv.y * 2.0);
      let bu = uv.x * 1.5 + row * 0.45;
      let mortar = max(smoothstep(0.08, 0.0, fract(uv.y * 2.0)), smoothstep(0.06, 0.0, fract(bu)));
      let stoneTone = 0.86 + 0.2 * hash21(vec2f(floor(bu), row));
      let carvedStone = vec3f(0.38, 0.32, 0.24) * stoneTone * dirtTone(uv) * (1.0 - 0.18 * mortar);
      let earth = mix(vec3f(0.28, 0.18, 0.10) * dirtTone(uv), carvedStone, painterly * 0.85);
      let lipShadow = smoothstep(cutoff - 0.14, cutoff - 0.02, fract(world.y)) * (1.0 - fringe) * painterly;
      let mossCap = mix(
        green * 0.92,
        meadowColor(frame.grassTip.rgb, world.xz) * 0.95,
        smoothstep(cutoff, 1.0, fract(world.y)) * 0.55,
      );
      return mix(earth * (1.0 - 0.16 * lipShadow), mossCap, fringe);
    }
    case ${P.dirt}u: { return base * dirtTone(uv); }
    case ${P.farmland}u: {
      if (face != 2u) { return vec3f(0.2, 0.11, 0.055) * dirtTone(uv); }
      let furrow = 0.7 + 0.3 * smoothstep(0.2, 0.5, abs(fract(world.z * 3.0) - 0.5));
      return base * furrow * (0.9 + 0.2 * valueNoise(uv * 9.0));
    }
    case ${P.stone}u: {
      let painterly = frame.lookParams.y;
      let crack = smoothstep(0.03, 0.0, abs(valueNoise(uv * 2.5) - 0.5));
      let row = floor(uv.y * 2.0);
      let bu = uv.x * 1.5 + row * 0.5;
      let joint = max(smoothstep(0.08, 0.0, fract(uv.y * 2.0)), smoothstep(0.06, 0.0, fract(bu)));
      let stone = base * (0.8 + 0.3 * fbm(uv * 1.7)) * (1.0 - 0.3 * crack) * (1.0 - 0.25 * joint * painterly);
      let moss = smoothstep(0.55, 0.85, valueNoise(uv * 2.2 + 7.1)) *
        smoothstep(0.45, 0.95, fract(world.y)) * painterly * 0.38;
      return mix(stone, meadowColor(frame.grassBase.rgb, world.xz) * 0.95, moss);
    }
    case ${P.sand}u: {
      return base * (0.9 + 0.08 * valueNoise(uv * 3.0) + 0.1 * valueNoise(uv * 23.0));
    }
    case ${P.planks}u: {
      let board = floor(uv.y * 4.0);
      let grain = valueNoise(vec2f(uv.x * 1.2 + board * 3.1, uv.y * 40.0));
      let gap = smoothstep(0.06, 0.0, fract(uv.y * 4.0));
      return base * (0.85 + 0.15 * hash21(vec2f(board, floor(uv.x))) + 0.12 * grain) * (1.0 - 0.5 * gap);
    }
    case ${P.bricks}u: {
      let row = floor(uv.y * 4.0);
      let bu = uv.x * 2.0 + row * 0.5;
      let mortar = max(smoothstep(0.07, 0.0, fract(uv.y * 4.0)), smoothstep(0.04, 0.0, fract(bu)));
      let tone = 0.85 + 0.25 * hash21(vec2f(floor(bu), row));
      return mix(base * tone * (0.92 + 0.1 * valueNoise(uv * 20.0)), vec3f(0.55, 0.53, 0.5), mortar);
    }
    case ${P.log}u: {
      if (horizontal) {
        let r = length(fract(uv) - 0.5);
        return base * vec3f(1.5, 1.35, 1.1) * (0.85 + 0.15 * sin(r * 40.0)) *
          (1.0 - 0.4 * smoothstep(0.42, 0.5, r));
      }
      return base * (0.7 + 0.35 * valueNoise(vec2f(uv.x * 9.0, uv.y * 1.2)));
    }
    case ${P.thatch}u: {
      let straw = valueNoise(vec2f(uv.x * 28.0 + uv.y * 4.0, uv.y * 2.5));
      return base * (0.75 + 0.4 * straw) * (1.0 - 0.25 * smoothstep(0.7, 1.0, fract(uv.y * 3.0)));
    }
    case ${P.cobble}u: {
      let n = valueNoise(uv * 3.0) + 0.5 * valueNoise(uv * 6.0);
      let gap = smoothstep(0.12, 0.0, abs(fract(n * 2.5) - 0.5));
      return base * (0.8 + 0.3 * hash21(floor(uv * 3.0 + n))) * (1.0 - 0.45 * gap);
    }
    case ${P.tiles}u: {
      let row = fract(uv.y * 3.0);
      let col = fract(uv.x * 3.0 + floor(uv.y * 3.0) * 0.5);
      let edge = smoothstep(0.75, 1.0, row) + smoothstep(0.06, 0.0, col) * 0.6;
      return base * (0.9 + 0.15 * hash21(floor(uv * 3.0))) * (1.0 - 0.35 * clamp(edge, 0.0, 1.0));
    }
    default: { return base * (0.93 + 0.1 * valueNoise(uv * 6.0)); }
  }
}

fn patternHeight(pattern: u32, world: vec3f, face: u32) -> f32 {
  let uv = faceUV(world, face);
  switch pattern {
    case ${P.farmland}u: {
      return select(1.0, smoothstep(0.0, 0.45, abs(fract(world.z * 3.0) - 0.5) * 2.0), face == 2u);
    }
    case ${P.stone}u: { return valueNoise(uv * 2.5) * 0.4 + 0.5; }
    case ${P.planks}u: { return smoothstep(0.09, 0.16, fract(uv.y * 4.0)) * 0.7 + 0.3; }
    case ${P.bricks}u: {
      let row = floor(uv.y * 4.0);
      let bu = uv.x * 2.0 + row * 0.5;
      let mortar = max(smoothstep(0.11, 0.05, fract(uv.y * 4.0)), smoothstep(0.08, 0.02, fract(bu)));
      return 1.0 - mortar;
    }
    case ${P.log}u: {
      if (isHorizontalFace(face)) { return 0.5 + 0.5 * sin(length(fract(uv) - 0.5) * 40.0); }
      return valueNoise(vec2f(uv.x * 9.0, uv.y * 1.2));
    }
    case ${P.cobble}u: {
      let n = valueNoise(uv * 3.0) + 0.5 * valueNoise(uv * 6.0);
      return 1.0 - smoothstep(0.16, 0.05, abs(fract(n * 2.5) - 0.5)) * 0.8;
    }
    case ${P.tiles}u: {
      let row = fract(uv.y * 3.0);
      let col = fract(uv.x * 3.0 + floor(uv.y * 3.0) * 0.5);
      return 1.0 - clamp(smoothstep(0.7, 0.95, row) + smoothstep(0.1, 0.02, col), 0.0, 1.0) * 0.6;
    }
    case ${P.thatch}u: { return 0.6 + 0.4 * valueNoise(vec2f(uv.x * 28.0 + uv.y * 4.0, uv.y * 2.5)); }
    default: { return 0.5; }
  }
}

fn patternRough(pattern: u32) -> f32 {
  switch pattern {
    case ${P.tiles}u: { return 0.42; }
    case ${P.stone}u: { return 0.78; }
    case ${P.cobble}u: { return 0.85; }
    case ${P.planks}u: { return 0.8; }
    case ${P.bricks}u: { return 0.88; }
    case ${P.log}u: { return 0.9; }
    case ${P.thatch}u: { return 0.95; }
    case ${P.farmland}u, ${P.dirt}u: { return 0.95; }
    case ${P.grass}u, ${P.sand}u: { return 0.92; }
    default: { return 0.85; }
  }
}

fn groundMaterial(block: u32, world: vec3f, c: vec2i, s: vec4u) -> u32 {
  if (s.g != block || !isNaturalGround(block)) { return block; }
  if (isGrassy(s, world.xz)) { return 1u; }
  let last = vec2i(textureDimensions(surface)) - 1;
  if (block != 1u) {
    let wobble = vec2f(valueNoise(world.xz * 1.3), valueNoise(world.xz * 1.3 + 31.7)) - 0.5 +
      (vec2f(valueNoise(world.xz * 4.1 + 7.3), valueNoise(world.xz * 4.1 + 3.9)) - 0.5) * 0.35;
    let q = vec2i(floor(world.xz + wobble * 0.9));
    if (all(q == c)) { return block; }
    let n = textureLoad(surface, clamp(q, vec2i(0), last), 0);
    let near = abs(i32(n.r) - i32(s.r)) <= 1;
    if (near && n.g != 1u && isNaturalGround(n.g)) { return n.g; }
    return block;
  }
  let d = vec2i(select(-1, 1, fract(world.x) >= 0.5), select(-1, 1, fract(world.z) >= 0.5));
  let offsets = array<vec2i, 3>(vec2i(d.x, 0), vec2i(0, d.y), d);
  for (var i = 0; i < 3; i++) {
    let nb = textureLoad(surface, clamp(c + offsets[i], vec2i(0), last), 0).g;
    if (nb != 1u && isNaturalGround(nb)) { return nb; }
  }
  return block;
}

fn wetnessFrom(world: vec3f, shore: f32) -> f32 {
  let g = shore + (valueNoise(world.xz * 2.1) - 0.5) * 0.05;
  return smoothstep(0.64, 0.53, g);
}

@fragment fn fs(in: Out) -> @location(0) vec4f {
  let colCell = vec2i(floor(in.world.xz));
  let s = textureLoad(surface, colCell, 0);
  let field = fieldAt(in.world.xz);
  let block = select(in.block, groundMaterial(in.block, in.world, colCell, s), in.face == 2u);
  let info = blockInfo[block];
  let n = normalize(in.normal);
  let cell = floor(in.world - n * 0.5);
  let jitter = 0.95 + 0.1 * hash21(cell.xz + cell.y * 17.0);
  let pattern = u32(info.w);
  var albedo = patternAlbedo(pattern, info.rgb, in.world, in.face, field) * jitter;
  let depth = f32(s.a) - 0.12 - in.world.y;
  var wet = 0.0;
  if (in.face == 2u && field.y < 0.7) { wet = wetnessFrom(in.world, field.y); }
  if (in.face == 2u && block != 1u && isNaturalGround(block) && wet > 0.0 && (s.a == 0u || depth < 0.3)) {
    let above = 1.0 - smoothstep(0.0, 0.3, select(depth, 0.0, s.a == 0u));
    albedo *= mix(vec3f(1.0), vec3f(0.6, 0.64, 0.7), wet * above);
  }
  if (in.face == 2u && block == 1u) {
    albedo *= (0.85 + 0.3 * valueNoise(in.world.xz * 0.3)) * mix(1.0, field.x, 0.5);
  }
  let ao = mix(1.0, in.ao, frame.groundAmbient.w) * mix(1.0, field.x, 0.8) *
    (1.0 - pusherShade(in.world.xz) * 0.4);
  let h = patternHeight(pattern, in.world, in.face);
  let uv = faceUV(in.world, in.face) * 0.92;
  let grain = textureSample(grainTiles, grainSampler, uv, pattern).r;
  albedo *= 1.0 + (grain - 0.5) * vec3f(0.96, 0.82, 0.66);
  let footprint = max(length(dpdx(in.world)), length(dpdy(in.world)));
  let n2 = reliefNormal(
    n,
    in.world,
    (h - 0.5) * 0.16 * (1.0 - smoothstep(0.2, 0.9, footprint)) + grain * 0.018,
  );
  let underWater = s.a > 0u && depth > 0.0;
  let natural = isNaturalGround(block);
  let naturalSide = in.face != 2u && natural;
  let needLight = frame.sunDir.w > 0.001 &&
    (dot(n2, frame.sunDir.xyz) > 0.0 || underWater || naturalSide);
  var light = 0.0;
  if (needLight) { light = keyLight(in.world, n2); }
  let upMix = select(0.0, select(0.26, 0.38, in.face == 2u), natural);
  let lightingN = select(
    n2,
    normalize(mix(n2, vec3f(0.0, 1.0, 0.0), upMix)),
    natural,
  );
  let wrap = select(0.0, 0.22, natural);
  let shadeAo = select(ao, max(ao, 0.56), naturalSide);
  var color = shadeWith(albedo, lightingN, light, shadeAo, wrap) +
    albedo * (lampLight(in.world, n2) + groundBounce(n2)) * shadeAo +
    selfLit(albedo * fract(info.w) * EMISSIVE * mix(1.0, 1.8, frame.extra.x));

  let view = normalize(frame.cameraPos.xyz - in.world);
  var rough = patternRough(pattern);
  let exposedTop = in.face == 2u && in.world.y > f32(s.r) + 0.55;
  let rainWet = select(0.0, frame.weather2.y, exposedTop);
  if (rainWet > 0.0) { color *= 1.0 - rainWet * 0.16; }
  if (in.face == 2u) { rough = mix(rough, 0.2, max(wet, rainWet * 0.8)); }
  let gloss = 1.0 - rough;
  if (gloss > 0.03) {
    let hdir = normalize(view + frame.sunDir.xyz);
    color += frame.sunColor.rgb * frame.sunDir.w * light *
      pow(max(dot(n2, hdir), 0.0), mix(10.0, 200.0, gloss * gloss)) * gloss * gloss * 0.55;
    color += skyColor(reflect(-view, n2)) * pow(1.0 - max(dot(n2, view), 0.0), 5.0) * gloss * 0.6;
  }

  let painterly = frame.lookParams.y;
  if (naturalSide) {
    let col = hash21(floor(in.world.xz));
    let strata = 0.92 + 0.08 * sin(in.world.y * 2.3 + col * 9.0) +
      0.06 * valueNoise(vec2f(in.world.y * 1.4, col * 5.0));
    let seam = smoothstep(0.85, 0.98, sin(in.world.y * 1.9 + col * 6.0));
    color *= strata * (1.0 - 0.14 * seam);
    let mossBase = smoothstep(0.6 + 0.25 * painterly, 0.25, field.x) *
      smoothstep(0.6 + 0.2 * painterly, 0.3, field.y);
    let moss = mossBase * smoothstep(0.4 - 0.1 * painterly, 0.7, valueNoise(in.world.xz * 2.6 + in.world.y));
    color = mix(
      color,
      vec3f(0.11, 0.24, 0.065) * dirtTone(faceUV(in.world, in.face)) *
        (frame.skyZenith.rgb * frame.sunColor.w * 0.55 + frame.groundAmbient.rgb * 0.35 +
          light * frame.sunColor.rgb * frame.sunDir.w),
      moss * mix(0.7, 0.88, painterly),
    );
  }
  if (painterly > 0.01 && !natural) {
    let fuv = fract(faceUV(in.world, in.face));
    let edge = min(min(fuv.x, 1.0 - fuv.x), min(fuv.y, 1.0 - fuv.y));
    let bevel = smoothstep(0.0, 0.08, edge);
    let topEdge = smoothstep(0.86, 0.96, fuv.y) * select(0.0, 1.0, !isHorizontalFace(in.face));
    color *= mix(1.0, 0.86 + 0.14 * bevel + topEdge * 0.08, painterly * 0.85);
  }

  if (exposedTop && !underWater && frame.weather2.y > 0.45) {
    let puddlePatch = smoothstep(0.64, 0.82, valueNoise(in.world.xz * 2.4 + vec2f(4.2, 8.1))) *
      smoothstep(0.3, 0.68, valueNoise(in.world.xz * 7.5 + vec2f(1.7, 5.3)));
    let flat = smoothstep(0.82, 0.96, n.y);
    let puddle = puddlePatch * flat * smoothstep(0.45, 0.78, frame.weather2.y);
    if (puddle > 0.01) {
      let r = reflect(-view, n2);
      let skyRef = skyColor(r) * (0.45 + 0.55 * frame.sunColor.w);
      color = mix(color, skyRef, puddle * 0.28);
      let hp = normalize(view + frame.sunDir.xyz);
      color += frame.sunColor.rgb * frame.sunDir.w * light *
        pow(max(dot(n2, hp), 0.0), 260.0) * puddle * 1.6;
    }
  }

  if (underWater) {
    let t = frame.cameraPos.w;
    let q = in.world.xz * 1.3;
    let c1 = valueNoise(q + vec2f(t * 0.35, t * 0.2));
    let c2 = valueNoise(q * 1.7 - vec2f(t * 0.25, -t * 0.3));
    let caustic = pow(1.0 - abs(c1 - c2), 6.0) * smoothstep(0.0, 0.6, depth) * exp(-depth * 0.5);
    color += albedo * frame.sunColor.rgb * frame.sunDir.w * caustic * 0.5 * light;
    color *= exp(-depth * vec3f(0.85, 0.36, 0.26));
  }
  return vec4f(fog(color, in.world), 1.0);
}
`;
