import type { Mat4 } from "../math.ts";
import { clamp, clamp01 } from "./gpu_util.ts";
import { MeshBuilder } from "./mesh_builder.ts";

export const VERTEX_BYTES = 24;
export const INSTANCE_FLOATS = 20;

export interface MeshSlice {
  firstIndex: number;
  indexCount: number;
  baseVertex: number;
}

export interface MeshRange extends MeshSlice {
  radius: number;
  low: MeshSlice;
}

function encodeSnorm8(value: number): number {
  return Math.round(clamp(value, -1, 1) * 127);
}

function encodeSrgb8(linear: number): number {
  return Math.round(Math.pow(clamp01(linear), 1 / 2.2) * 255);
}

export class MeshLibrary {
  version = 0;
  private names = new Map<string, number>();
  private meshes: MeshBuilder[] = [];
  private lows: (MeshBuilder | null)[] = [];

  define(name: string, build: (b: MeshBuilder) => void, low?: (b: MeshBuilder) => void): number {
    const full = new MeshBuilder();
    build(full);
    let lowMesh: MeshBuilder | null = null;
    if (low) {
      const candidate = new MeshBuilder();
      low(candidate);
      if (candidate.indices.length < full.indices.length) lowMesh = candidate;
    }
    let id = this.names.get(name);
    if (id === undefined) {
      id = this.meshes.length;
      this.names.set(name, id);
      this.meshes.push(full);
    } else {
      this.meshes[id] = full;
    }
    this.lows[id] = lowMesh;
    this.version++;
    return id;
  }

  id(name: string): number {
    const id = this.names.get(name);
    if (id === undefined) throw new Error(`no model template "${name}"`);
    return id;
  }

  get size(): number {
    return this.meshes.length;
  }

  pack(): {
    vertices: Uint8Array<ArrayBuffer>;
    indices: Uint32Array<ArrayBuffer>;
    ranges: MeshRange[];
  } {
    let vertexCount = 0;
    let indexCount = 0;
    for (const mesh of this.meshes) {
      vertexCount += mesh.vertexCount;
      indexCount += mesh.indices.length;
    }
    for (const low of this.lows) {
      if (!low) continue;
      vertexCount += low.vertexCount;
      indexCount += low.indices.length;
    }
    const vertices = new Uint8Array(Math.max(1, vertexCount) * VERTEX_BYTES);
    const view = new DataView(vertices.buffer);
    const indices = new Uint32Array(Math.max(1, indexCount));
    const ranges: MeshRange[] = [];
    let vertexOffset = 0;
    let indexOffset = 0;

    const emit = (mesh: MeshBuilder) => {
      let radius = 0;
      for (let i = 0; i < mesh.vertexCount; i++) {
        const offset = (vertexOffset + i) * VERTEX_BYTES;
        const x = mesh.positions[i * 3];
        const y = mesh.positions[i * 3 + 1];
        const z = mesh.positions[i * 3 + 2];
        radius = Math.max(radius, Math.hypot(x, y, z));
        view.setFloat32(offset, x, true);
        view.setFloat32(offset + 4, y, true);
        view.setFloat32(offset + 8, z, true);
        view.setInt8(offset + 12, encodeSnorm8(mesh.normals[i * 3]));
        view.setInt8(offset + 13, encodeSnorm8(mesh.normals[i * 3 + 1]));
        view.setInt8(offset + 14, encodeSnorm8(mesh.normals[i * 3 + 2]));
        view.setInt8(offset + 15, encodeSnorm8(mesh.glows[i] ?? 0));
        view.setUint8(offset + 16, encodeSrgb8(mesh.colors[i * 3]));
        view.setUint8(offset + 17, encodeSrgb8(mesh.colors[i * 3 + 1]));
        view.setUint8(offset + 18, encodeSrgb8(mesh.colors[i * 3 + 2]));
        view.setUint8(offset + 19, Math.round(clamp01(mesh.sways[i]) * 255));
        view.setUint8(offset + 20, Math.round(clamp01(mesh.roughs[i] ?? 0.85) * 255));
        view.setUint8(offset + 21, mesh.patterns[i]);
      }
      indices.set(mesh.indices, indexOffset);
      const slice = {
        firstIndex: indexOffset,
        indexCount: mesh.indices.length,
        baseVertex: vertexOffset,
        radius,
      };
      vertexOffset += mesh.vertexCount;
      indexOffset += mesh.indices.length;
      return slice;
    };

    for (const mesh of this.meshes) {
      const emitted = emit(mesh);
      ranges.push({
        ...emitted,
        low: {
          firstIndex: emitted.firstIndex,
          indexCount: emitted.indexCount,
          baseVertex: emitted.baseVertex,
        },
      });
    }
    for (let i = 0; i < this.meshes.length; i++) {
      const low = this.lows[i];
      if (!low) continue;
      const emitted = emit(low);
      ranges[i].low = {
        firstIndex: emitted.firstIndex,
        indexCount: emitted.indexCount,
        baseVertex: emitted.baseVertex,
      };
    }
    return { vertices, indices, ranges };
  }
}

export class InstanceBatch {
  count = 0;
  sorted = new Float32Array(INSTANCE_FLOATS * 64);
  first = new Uint32Array(16);
  counts = new Uint32Array(16);
  sortedIds = new Uint32Array(64);
  private data = new Float32Array(INSTANCE_FLOATS * 64);
  private ids = new Uint32Array(64);

  clear() {
    this.count = 0;
  }

  add(id: number, m: Mat4, r = 1, g = 1, b = 1, wind = 0) {
    if (this.count === this.ids.length) this.grow();
    const offset = this.count * INSTANCE_FLOATS;
    this.data.set(m, offset);
    this.data[offset + 16] = r;
    this.data[offset + 17] = g;
    this.data[offset + 18] = b;
    this.data[offset + 19] = wind;
    this.ids[this.count++] = id;
  }

  sort(templates: number) {
    if (this.counts.length < templates) {
      this.counts = new Uint32Array(templates * 2);
      this.first = new Uint32Array(templates * 2);
    }
    if (this.sorted.length < this.data.length) this.sorted = new Float32Array(this.data.length);
    if (this.sortedIds.length < this.ids.length) this.sortedIds = new Uint32Array(this.ids.length);
    const { counts, first, ids, data, sorted, sortedIds } = this;
    counts.fill(0);
    for (let i = 0; i < this.count; i++) counts[ids[i]]++;
    let running = 0;
    for (let t = 0; t < counts.length; t++) {
      first[t] = running;
      running += counts[t];
    }
    for (let i = 0; i < this.count; i++) {
      const templateId = ids[i];
      const slot = first[templateId] + --counts[templateId];
      const src = i * INSTANCE_FLOATS;
      const dst = slot * INSTANCE_FLOATS;
      for (let k = 0; k < INSTANCE_FLOATS; k++) sorted[dst + k] = data[src + k];
      sortedIds[slot] = templateId;
    }
    for (let i = 0; i < this.count; i++) counts[ids[i]]++;
  }

  private grow() {
    const nextIds = new Uint32Array(this.ids.length * 2);
    nextIds.set(this.ids);
    this.ids = nextIds;
    const nextData = new Float32Array(this.data.length * 2);
    nextData.set(this.data);
    this.data = nextData;
  }
}
