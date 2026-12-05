import { frameWgsl } from "./frame.ts";
import type { Layouts } from "./renderer.ts";
import type { SurfaceTexture } from "./surface.ts";

/**
 * GPU rain: instanced streaks and tiny impact flecks in a camera-local volume. Placement,
 * wrapping and slant are all shader-driven (no CPU per-drop work). The shared surface texture's
 * top-solid height occludes rain under roofs, arches and ground; the renderer skips the pass
 * entirely when the weather is dry.
 */
const shader = frameWgsl + /* wgsl */ `
@group(1) @binding(0) var surface: texture_2d<u32>;

struct Out {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
  @location(1) alpha: f32,
  @location(2) kind: f32,
};

fn hash1(n: f32) -> f32 {
  return fract(sin(n * 127.1 + 311.7) * 43758.5453123);
}

fn wrapCentered(v: f32, width: f32) -> f32 {
  return fract(v / width) * width - width * 0.5;
}

fn culled() -> Out {
  var out: Out;
  out.pos = vec4f(0.0, 0.0, -1.0, 1.0);
  out.uv = vec2f(0.0);
  out.alpha = 0.0;
  out.kind = 0.0;
  return out;
}

fn surfaceTop(xz: vec2f) -> f32 {
  let size = vec2i(textureDimensions(surface));
  let cell = vec2i(floor(xz));
  if (any(cell < vec2i(0)) || any(cell >= size)) { return -1000.0; }
  let s = textureLoad(surface, cell, 0);
  if (s.r == 0u && s.g == 0u) { return -1000.0; }
  return f32(s.r) + 1.0;
}

@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> Out {
  let rain = frame.weather2.x;
  if (rain < 0.01) { return culled(); }
  let id = f32(ii);
  let splash = (ii % 6u) == 5u;
  let h0 = hash1(id + 0.13);
  let h1 = hash1(id + 11.31);
  let h2 = hash1(id + 29.77);
  let h3 = hash1(id + 47.19);
  let wind = frame.wind.xy * frame.wind.z;
  let t = frame.cameraPos.w;
  let cam = frame.cameraPos.xyz;

  if (splash) {
    // A sparse subset of instances lives at the surface as brief expanding flecks.
    let sx = cam.x + wrapCentered(h0 * 173.0 + wind.x * t * 0.5 - cam.x, 38.0);
    let sz = cam.z + wrapCentered(h1 * 219.0 + wind.y * t * 0.5 - cam.z, 38.0);
    let top = surfaceTop(vec2f(sx, sz));
    if (top < -100.0) { return culled(); }
    let phase = fract(t * (1.2 + h2 * 0.8) + h3);
    let center = vec3f(sx, top + 0.035 + phase * 0.08, sz);
    if (cam.y < top - 1.5) { return culled(); }
    let view = normalize(cam - center + vec3f(0.001, 0.0, 0.0));
    var side = cross(vec3f(0.0, 1.0, 0.0), view);
    if (length(side) < 0.01) { side = vec3f(1.0, 0.0, 0.0); }
    side = normalize(side);
    let up2 = normalize(cross(view, side));
    let ux = select(-1.0, 1.0, (vi & 1u) != 0u);
    let uy = select(-1.0, 1.0, (vi & 2u) != 0u);
    let size = mix(0.035, 0.16, phase) * (0.65 + h2 * 0.7);
    let p = center + side * ux * size + up2 * uy * size * 0.45;
    return Out(frame.viewProj * vec4f(p, 1.0), vec2f(ux, uy),
      rain * (1.0 - phase) * 0.45, 1.0);
  }

  let speed = mix(10.0, 17.0, rain) * (0.82 + h2 * 0.36);
  let sx = cam.x + wrapCentered(h0 * 181.0 + wind.x * t * 2.2 - cam.x, 44.0);
  let sz = cam.z + wrapCentered(h1 * 227.0 + wind.y * t * 2.2 - cam.z, 44.0);
  let sy = cam.y + wrapCentered(h2 * 97.0 - t * speed - cam.y, 25.0);
  let top = surfaceTop(vec2f(sx, sz));
  if (sy < top + 0.05) { return culled(); }

  let fall = normalize(vec3f(wind.x * 0.34, -1.0, wind.y * 0.34));
  let len = mix(0.45, 0.9, rain) * (0.75 + h3 * 0.5);
  // Do not let the streak's lower end penetrate the roof/ground plane in its column.
  let clearance = sy - top;
  if (clearance < len * 0.45) { return culled(); }
  let center = vec3f(sx, sy, sz);
  let view = normalize(cam - center + vec3f(0.001, 0.0, 0.0));
  var side = cross(fall, view);
  if (length(side) < 0.01) { side = vec3f(1.0, 0.0, 0.0); }
  side = normalize(side);
  let ux = select(-1.0, 1.0, (vi & 1u) != 0u);
  let uy = select(-1.0, 1.0, (vi & 2u) != 0u);
  let width = mix(0.006, 0.014, rain);
  let p = center + fall * uy * len * 0.5 + side * ux * width;
  let dist = length(cam - center);
  let fade = smoothstep(2.0, 5.0, dist) * (1.0 - smoothstep(24.0, 42.0, dist));
  return Out(frame.viewProj * vec4f(p, 1.0), vec2f(ux, uy), rain * fade * 0.36, 0.0);
}

@fragment fn fs(in: Out) -> @location(0) vec4f {
  let across = 1.0 - abs(in.uv.x);
  let along = 1.0 - abs(in.uv.y);
  let shape = select(across * (0.35 + along * 0.65), across * along, in.kind > 0.5);
  let a = in.alpha * shape;
  if (a < 0.004) { discard; }
  let color = mix(vec3f(0.62, 0.72, 0.86), vec3f(0.9, 0.96, 1.0), in.kind);
  return vec4f(color, a);
}
`;

export class RainRenderer {
  private layout: GPUBindGroupLayout;
  private bindGroup: GPUBindGroup;
  private pipeline: GPURenderPipeline;

  constructor(device: GPUDevice, surface: SurfaceTexture, layouts: Layouts) {
    this.layout = device.createBindGroupLayout({
      entries: [{
        binding: 0,
        visibility: GPUShaderStage.VERTEX,
        texture: { sampleType: "uint" },
      }],
    });
    this.bindGroup = device.createBindGroup({
      layout: this.layout,
      entries: [{ binding: 0, resource: surface.view }],
    });
    const module = device.createShaderModule({ code: shader, label: "rain" });
    this.pipeline = device.createRenderPipeline({
      label: "rain",
      layout: device.createPipelineLayout({ bindGroupLayouts: [layouts.shadowFrame, this.layout] }),
      vertex: { module, entryPoint: "vs" },
      fragment: {
        module,
        entryPoint: "fs",
        targets: [{
          format: layouts.colorFormat,
          blend: {
            color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha" },
            alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha" },
          },
        }],
      },
      primitive: { topology: "triangle-strip", cullMode: "none" },
      depthStencil: {
        format: layouts.depthFormat,
        depthWriteEnabled: false,
        depthCompare: "less",
      },
      multisample: { count: layouts.samples },
    });
  }

  /** Draw with the frame-only bind group (`plainFrameBindGroup`). */
  drawDrops(pass: GPURenderPassEncoder, frame: GPUBindGroup, quality: "low" | "medium" | "high") {
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, frame);
    pass.setBindGroup(1, this.bindGroup);
    pass.draw(4, quality === "high" ? 1200 : quality === "medium" ? 600 : 250);
  }
}
