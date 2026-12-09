export class GpuTimer {
  private querySet: GPUQuerySet;
  private resolveBuffer: GPUBuffer;
  private readBuffer: GPUBuffer;
  private busy = false;
  private pendingCopy = false;
  private smoothed = 0;

  constructor(device: GPUDevice) {
    this.querySet = device.createQuerySet({ type: "timestamp", count: 2 });
    this.resolveBuffer = device.createBuffer({
      size: 16,
      usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
    });
    this.readBuffer = device.createBuffer({
      size: 16,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    });
  }

  writes(which: 0 | 1): GPURenderPassTimestampWrites {
    return which === 0
      ? { querySet: this.querySet, beginningOfPassWriteIndex: 0 }
      : { querySet: this.querySet, endOfPassWriteIndex: 1 };
  }

  resolve(encoder: GPUCommandEncoder) {
    encoder.resolveQuerySet(this.querySet, 0, 2, this.resolveBuffer, 0);
    this.pendingCopy = !this.busy;
    if (this.pendingCopy) encoder.copyBufferToBuffer(this.resolveBuffer, 0, this.readBuffer, 0, 16);
  }

  read(onMs: (ms: number) => void) {
    if (!this.pendingCopy) return;
    this.busy = true;
    this.readBuffer.mapAsync(GPUMapMode.READ).then(() => {
      const [start, end] = new BigInt64Array(this.readBuffer.getMappedRange());
      this.readBuffer.unmap();
      this.busy = false;
      const ms = Number(end - start) / 1e6;
      if (ms > 0 && ms < 60_000) {
        this.smoothed = this.smoothed ? this.smoothed * 0.9 + ms * 0.1 : ms;
        onMs(this.smoothed);
      }
    }).catch(() => {});
  }

  destroy() {
    this.querySet.destroy();
    this.resolveBuffer.destroy();
    this.readBuffer.destroy();
  }
}
