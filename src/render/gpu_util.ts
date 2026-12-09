export type Rgb = readonly [number, number, number];

export const CAMERA_NEAR = 0.5;
export const CAMERA_FAR = 4000;
export const CAMERA_DEFAULT_FOV_Y = 0.68;

export const NEIGHBORS_8: readonly (readonly [number, number])[] = [
  [-1, -1],
  [0, -1],
  [1, -1],
  [-1, 0],
  [1, 0],
  [-1, 1],
  [0, 1],
  [1, 1],
];

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function clamp01(value: number): number {
  return value <= 0 ? 0 : value >= 1 ? 1 : value;
}

export function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function mixRgb(a: Rgb, b: Rgb, t: number): [number, number, number] {
  return [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

export function srgbToLinear(channel8Bit: number): number {
  return Math.pow(channel8Bit / 255, 2.2);
}

export function hexToLinearRgb(hex: string): [number, number, number] {
  const packed = parseInt(hex.slice(1), 16);
  return [
    srgbToLinear(packed >> 16),
    srgbToLinear((packed >> 8) & 255),
    srgbToLinear(packed & 255),
  ];
}

export const ALPHA_BLEND: GPUBlendState = {
  color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha" },
  alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha" },
};

export const PREMULTIPLIED_BLEND: GPUBlendState = {
  color: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
  alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
};

export const ADDITIVE_BLEND: GPUBlendState = {
  color: { srcFactor: "one", dstFactor: "one", operation: "add" },
  alpha: { srcFactor: "one", dstFactor: "one", operation: "add" },
};

export function createDataBuffer(
  device: GPUDevice,
  data: BufferSource,
  usage: GPUBufferUsageFlags,
  label?: string,
): GPUBuffer {
  const byteLength = Math.max(4, (data.byteLength + 3) & ~3);
  const buffer = device.createBuffer({
    label,
    size: byteLength,
    usage: usage | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(buffer, 0, data);
  return buffer;
}

export function runFullscreenPass(
  encoder: GPUCommandEncoder,
  target: GPUTextureView,
  pipeline: GPURenderPipeline,
  frameBindGroup: GPUBindGroup,
  inputBindGroup: GPUBindGroup,
  loadOp: GPULoadOp = "clear",
  label?: string,
) {
  const pass = encoder.beginRenderPass({
    label,
    colorAttachments: [{
      view: target,
      loadOp,
      storeOp: "store",
      clearValue: loadOp === "clear" ? { r: 0, g: 0, b: 0, a: 0 } : undefined,
    }],
  });
  pass.setPipeline(pipeline);
  pass.setBindGroup(0, frameBindGroup);
  pass.setBindGroup(1, inputBindGroup);
  pass.draw(3);
  pass.end();
}
