import { deepStrictEqual as assertEquals, strictEqual } from "node:assert/strict";
import { PipelineVariants } from "./gpu_util.ts";

function fakeDevice() {
  const asyncLabels: string[] = [];
  const syncLabels: string[] = [];
  const device = {
    createRenderPipelineAsync(desc: GPURenderPipelineDescriptor) {
      asyncLabels.push(desc.label ?? "");
      return Promise.resolve({ label: desc.label } as unknown as GPURenderPipeline);
    },
    createRenderPipeline(desc: GPURenderPipelineDescriptor) {
      syncLabels.push(desc.label ?? "");
      return { label: desc.label } as unknown as GPURenderPipeline;
    },
  } as unknown as GPUDevice;
  return { device, asyncLabels, syncLabels };
}

Deno.test("PipelineVariants compiles only the eager variant first and defers the rest", async () => {
  const { device, asyncLabels, syncLabels } = fakeDevice();
  const invoked: number[] = [];
  const factories = [0, 1, 2].map((index) => () => {
    invoked.push(index);
    return { label: `v${index}` } as GPURenderPipelineDescriptor;
  });

  const variants = await PipelineVariants.compile(device, factories, 0);
  assertEquals(invoked, [0]);
  assertEquals(asyncLabels, ["v0"]);
  assertEquals(syncLabels, []);

  strictEqual(variants.get(0).label, "v0");
  strictEqual(variants.get(2).label, "v2");
  assertEquals(invoked, [0, 2]);
  assertEquals(syncLabels, ["v2"]);

  await variants.compileRest();
  assertEquals(invoked, [0, 2, 1]);
  assertEquals(asyncLabels, ["v0", "v1"]);
  strictEqual(variants.get(1).label, "v1");
  assertEquals(syncLabels, ["v2"]);
});
