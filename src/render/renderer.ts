import type { Camera } from "../camera.ts";
import { frustumPlanes } from "../math.ts";
import type { BlockRegistry } from "../sim/blocks.ts";
import type { CatalogLookup } from "../sim/catalog_types.ts";
import type { LightField } from "../sim/light.ts";
import type { Objects } from "../sim/objects.ts";
import type { Props } from "../sim/props.ts";
import type { WaterFlow } from "../sim/waterflow.ts";
import { SEA_LEVEL, World } from "../sim/world.ts";
import type { AgentView, AnimalView, BodyPose } from "../simclient.ts";
import { AmbientOcclusion, type AoPipelines, compileAo } from "./ao.ts";
import { BodyModels, buildBodies } from "./body.ts";
import { compileCrops, type CropPipelines, CropRenderer } from "./crops.ts";
import { compileDecals, type DecalPipelines, FloatseeDecals } from "./decals.ts";
import { compileDepthDown, DepthDown, type DepthDownPipelines } from "./depthdown.ts";
import { buildAnimals, buildFish, defineFishModels, FaunaModels, type FishModel } from "./fauna.ts";
import { FieldMap } from "./fieldmap.ts";
import { anyGrowing, buildObjects, buildProps, CropLooks, FloraModels } from "./flora.ts";
import { F } from "./frame.ts";
import { CAMERA_FAR, CAMERA_NEAR } from "./gpu_util.ts";
import {
  compileGrass,
  type GrassPipelines,
  GrassRenderer,
  MAX_BLADES,
  MAX_BLADES_LIGHT,
} from "./grass.ts";
import { compileLife, type LifePipelines, LifeRenderer } from "./life.ts";
import { LightTexture } from "./lighttex.ts";
import { applyLook, type Look, type Weather } from "./look.ts";
import { createMaterialTexture } from "./materials.ts";
import { InstanceBatch, MeshLibrary } from "./meshes.ts";
import { compileModels, ModelBatch, type ModelPipelines, ModelRenderer } from "./models.ts";
import { compileParticles, type ParticlePipelines, ParticleRenderer } from "./particles.ts";
import { compilePost, type PostPipelines, PostRenderer } from "./post.ts";
import { PusherCollector } from "./pushers.ts";
import { compileRain, type RainPipelines, RainRenderer } from "./rain.ts";
import { ShadowCascades } from "./shadows.ts";
import { compileShafts, LightShafts, type ShaftPipelines } from "./shafts.ts";
import { compileSky, SkyRenderer } from "./sky.ts";
import { SurfaceTexture } from "./surface.ts";
import { CaptureReadback, type DepthEffects, SceneTargets } from "./targets.ts";
import {
  compileTerrain,
  type PremeshedChunks,
  type TerrainPipelines,
  TerrainRenderer,
} from "./terrain.ts";
import { GpuTimer } from "./timer.ts";
import { compileWater, type WaterPipelines, WaterRenderer, waterVariant } from "./water.ts";

export interface Layouts {
  frame: GPUBindGroupLayout;
  shadowFrame: GPUBindGroupLayout;
  scene: GPUBindGroupLayout;
  colorFormat: GPUTextureFormat;
  depthFormat: GPUTextureFormat;
  samples: number;
}

const LOD_DISTANCES: Record<Quality, number> = { low: 22, medium: 46, high: 75 };

export interface RendererOptions {
  lightweight?: boolean;
}

export interface SceneState {
  seed: number;
  agents: AgentView[];
  animals: AnimalView[];
  schools: Float32Array;
  crops: Float32Array;
  cropsVersion: number;
  cropsTick: number;
  blocks: BlockRegistry;
  catalog: CatalogLookup;
  props: Props | null;
  objects: Objects | null;
  bodies: Map<number, BodyPose>;
  tick: number;
  day: number;
  weather: Weather;
  light: LightField | null;
  flow: WaterFlow | null;
  fires: Float32Array;
}

export interface RenderTarget {
  view: GPUTextureView;
  width: number;
  height: number;
  format: GPUTextureFormat;
}

export interface Capture {
  width: number;
  height: number;
  data: Uint8ClampedArray<ArrayBuffer>;
}

export interface RenderStats {
  gpuMs: number;
  grassBlades: number;
  chunksRebuilt: number;
  terrainQuads: number;
  floraInstances: number;
  bodyInstances: number;
  fieldMapMs: number;
  estVramMB: number;
}

export type Quality = "low" | "medium" | "high";

function createLayouts(device: GPUDevice, samples: number): Layouts {
  const VF = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT | GPUShaderStage.COMPUTE;
  return {
    frame: device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: VF, buffer: {} },
        {
          binding: 1,
          visibility: VF,
          texture: { sampleType: "depth", viewDimension: "2d-array" },
        },
        { binding: 2, visibility: VF, sampler: { type: "comparison" } },
        { binding: 3, visibility: VF, texture: { sampleType: "float", viewDimension: "3d" } },
        { binding: 4, visibility: VF, sampler: { type: "filtering" } },
        { binding: 5, visibility: VF, texture: { sampleType: "float" } },
        { binding: 6, visibility: VF, sampler: { type: "filtering" } },
        {
          binding: 7,
          visibility: GPUShaderStage.FRAGMENT,
          texture: { viewDimension: "2d-array" },
        },
        { binding: 8, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "filtering" } },
      ],
    }),
    shadowFrame: device.createBindGroupLayout({
      entries: [{
        binding: 0,
        visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
        buffer: {},
      }],
    }),
    scene: device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "float" } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "filtering" } },
        {
          binding: 2,
          visibility: GPUShaderStage.FRAGMENT,
          texture: { sampleType: "depth", multisampled: samples > 1, viewDimension: "2d" },
        },
        { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "float" } },
      ],
    }),
    colorFormat: "rgba16float",
    depthFormat: "depth24plus",
    samples,
  };
}

export interface RendererPipelines {
  lightweight: boolean;
  layouts: Layouts;
  terrain: TerrainPipelines;
  grass: GrassPipelines;
  water: WaterPipelines;
  sky: GPURenderPipeline;
  post: PostPipelines;
  models: ModelPipelines | null;
  decals: DecalPipelines | null;
  crops: CropPipelines | null;
  particles: ParticlePipelines | null;
  rain: RainPipelines | null;
  life: LifePipelines | null;
  depthDown: DepthDownPipelines | null;
  ao: AoPipelines | null;
  shafts: ShaftPipelines | null;
  compileMs: Record<string, number>;
}

export async function compileRendererPipelines(
  device: GPUDevice,
  options: RendererOptions & { outputFormat: GPUTextureFormat },
): Promise<RendererPipelines> {
  const lightweight = options.lightweight ?? false;
  const compileStart = performance.now();
  const compileMs: Record<string, number> = {};
  const layouts = createLayouts(device, lightweight ? 1 : 4);
  const named = <T>(name: string, promise: Promise<T>): Promise<T> =>
    promise.then((value) => {
      compileMs[name] = performance.now() - compileStart;
      return value;
    }).catch((e) => {
      throw new Error(`${name}: ${e instanceof Error ? e.message : String(e)}`);
    });
  const [terrain, grass, water, sky, post] = await Promise.all([
    named("terrain", compileTerrain(device, layouts)),
    named("grass", compileGrass(device, layouts, lightweight)),
    named("water", compileWater(device, layouts, waterVariant(false, false))),
    named("sky", compileSky(device, layouts)),
    named("post", compilePost(device, layouts, options.outputFormat)),
  ]);
  return {
    lightweight,
    layouts,
    terrain,
    grass,
    water,
    sky,
    post,
    models: null,
    decals: null,
    crops: null,
    particles: null,
    rain: null,
    life: null,
    depthDown: null,
    ao: null,
    shafts: null,
    compileMs,
  };
}

export class WorldResources {
  readonly lightField: LightTexture;
  readonly fieldmap: FieldMap;
  readonly materialTexture: GPUTexture;
  readonly surface: SurfaceTexture;

  constructor(device: GPUDevice, world: World, lightweight: boolean) {
    this.lightField = new LightTexture(device, world, lightweight);
    this.fieldmap = new FieldMap(device, world);
    this.materialTexture = createMaterialTexture(device);
    this.surface = new SurfaceTexture(device, world);
  }

  prepare(props: Props | null, tick: number) {
    this.surface.update();
    this.fieldmap.update(this.surface, props, tick);
  }

  destroy() {
    this.surface.destroy();
    this.fieldmap.destroy();
    this.materialTexture.destroy();
    this.lightField.destroy();
  }
}

export class Renderer {
  readonly stats: RenderStats = {
    gpuMs: 0,
    grassBlades: 0,
    chunksRebuilt: 0,
    terrainQuads: 0,
    floraInstances: 0,
    bodyInstances: 0,
    fieldMapMs: 0,
    estVramMB: 0,
  };
  debug = new Set<string>();
  grassDensity = 1;
  quality: Quality = "high";
  readonly library = new MeshLibrary();
  particles: ParticleRenderer | null = null;
  rain: RainRenderer | null = null;
  life: LifeRenderer | null = null;

  private layouts: Layouts;
  private frameData = new Float32Array(F.size);
  private frameBuffer: GPUBuffer;
  private frameBindGroup: GPUBindGroup;
  private plainFrameBindGroup: GPUBindGroup;
  private sceneSampler: GPUSampler;
  private shadows: ShadowCascades;
  private pushers = new PusherCollector();
  private planes = new Float32Array(24);
  private terrain: TerrainRenderer;
  private grass: GrassRenderer;
  private surface: SurfaceTexture;
  private materialTexture: GPUTexture;
  private fieldmap: FieldMap;
  private water: WaterRenderer;
  private sky: SkyRenderer;
  private post: PostRenderer;
  private models: ModelRenderer | null = null;
  private bodyModels: BodyModels;
  private bodies = new ModelBatch(new InstanceBatch());
  private decals: FloatseeDecals | null = null;
  private floraModels: FloraModels;
  private faunaModels: FaunaModels;
  private fishModels: FishModel[];
  private flora = new ModelBatch(new InstanceBatch(), 0, 3);
  private groundCover = new ModelBatch(new InstanceBatch(), 70, 1);
  private floraVersion = -1;
  private floraBuiltAt = 0;
  private crops: CropRenderer | null = null;
  private cropLooks = new CropLooks();
  private cropLooksVersion = -1;
  private viewTargets: SceneTargets | null = null;
  private shotTargets: SceneTargets | null = null;
  private captureReadback = new CaptureReadback();
  private depthEffects: DepthEffects | null = null;
  private timer: GpuTimer | null;
  private lightField: LightTexture;
  private lightweightTier: boolean;
  private stampStarted = false;
  private destroyed = false;
  private sceneCompile: Promise<void> | null = null;
  private qualityCompile: Promise<void> | null = null;

  constructor(
    private device: GPUDevice,
    private world: World,
    private compiled: RendererPipelines,
    resources: WorldResources,
  ) {
    const { lightweight } = compiled;
    this.lightweightTier = lightweight;
    this.layouts = compiled.layouts;

    this.frameBuffer = device.createBuffer({
      size: this.frameData.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.sceneSampler = device.createSampler({ magFilter: "linear", minFilter: "linear" });
    this.shadows = new ShadowCascades(device, this.layouts.shadowFrame, lightweight);
    const shadowSampler = device.createSampler({
      compare: "less",
      magFilter: "linear",
      minFilter: "linear",
    });
    this.lightField = resources.lightField;
    this.fieldmap = resources.fieldmap;
    this.materialTexture = resources.materialTexture;
    this.frameBindGroup = device.createBindGroup({
      layout: this.layouts.frame,
      entries: [
        { binding: 0, resource: { buffer: this.frameBuffer } },
        { binding: 1, resource: this.shadows.arrayView },
        { binding: 2, resource: shadowSampler },
        { binding: 3, resource: this.lightField.view },
        { binding: 4, resource: this.lightField.sampler },
        { binding: 5, resource: this.fieldmap.view },
        { binding: 6, resource: this.fieldmap.sampler },
        { binding: 7, resource: this.materialTexture.createView({ dimension: "2d-array" }) },
        {
          binding: 8,
          resource: device.createSampler({
            addressModeU: "repeat",
            addressModeV: "repeat",
            magFilter: "linear",
            minFilter: "linear",
            mipmapFilter: "linear",
          }),
        },
      ],
    });
    this.plainFrameBindGroup = device.createBindGroup({
      layout: this.layouts.shadowFrame,
      entries: [{ binding: 0, resource: { buffer: this.frameBuffer } }],
    });

    this.surface = resources.surface;
    this.terrain = new TerrainRenderer(device, world, this.surface, compiled.terrain);
    this.grass = new GrassRenderer(device, this.surface, lightweight, compiled.grass);
    this.water = new WaterRenderer(device, this.surface, compiled.water);
    this.sky = new SkyRenderer(compiled.sky);
    this.post = new PostRenderer(device, this.layouts, compiled.post);
    this.bodyModels = new BodyModels(this.library);
    this.floraModels = new FloraModels(this.library);
    this.faunaModels = new FaunaModels(this.library);
    this.fishModels = defineFishModels(this.library);
    if (compiled.models) this.models = new ModelRenderer(device, this.library, compiled.models);
    if (compiled.decals) this.decals = new FloatseeDecals(device, compiled.decals);
    if (compiled.crops) this.crops = new CropRenderer(device, compiled.crops);
    if (compiled.particles) this.particles = new ParticleRenderer(device, compiled.particles);
    if (compiled.rain) this.rain = new RainRenderer(device, this.surface, compiled.rain);
    if (compiled.life) this.life = new LifeRenderer(device, this.surface, compiled.life);
    this.timer = device.features.has("timestamp-query") ? new GpuTimer(device) : null;
  }

  get sceneReady(): boolean {
    return (
      this.models !== null &&
      this.decals !== null &&
      this.crops !== null &&
      this.particles !== null &&
      this.rain !== null &&
      this.life !== null
    );
  }

  get deferredReady(): boolean {
    return (
      this.sceneReady &&
      this.post.hasBloom &&
      this.compiled.depthDown !== null &&
      this.compiled.ao !== null &&
      this.compiled.shafts !== null
    );
  }

  get terrainReady(): boolean {
    return !this.terrain.hasDirtyChunks();
  }

  setPremeshed(premeshed: PremeshedChunks) {
    this.terrain.setPremeshed(premeshed);
  }

  destroy() {
    this.destroyed = true;
    this.frameBuffer.destroy();
    this.shadows.destroy();
    this.viewTargets?.destroy();
    this.shotTargets?.destroy();
    this.captureReadback.destroy();
    this.surface.destroy();
    this.fieldmap.destroy();
    this.materialTexture.destroy();
    this.terrain.destroy();
    this.grass.destroy();
    this.water.destroy();
    this.lightField.destroy();
    this.post.destroy();
    this.models?.destroy();
    this.decals?.destroy();
    this.bodies.destroy();
    this.flora.destroy();
    this.groundCover.destroy();
    this.crops?.destroy();
    this.particles?.destroy();
    this.timer?.destroy();
  }

  render(
    camera: Camera,
    look: Look,
    timeOfDay: number,
    time: number,
    scene: SceneState,
    out: RenderTarget,
    capture = false,
  ) {
    const { device } = this;
    const low = this.quality === "low";
    const effectPipelines = this.compiled.depthDown && this.compiled.ao && this.compiled.shafts
      ? this.compiled
      : null;
    const depthEffects = low || !effectPipelines ? null : (this.depthEffects ??= {
      depthDown: new DepthDown(device, effectPipelines.depthDown!),
      ao: new AmbientOcclusion(device, effectPipelines.ao!),
      shafts: new LightShafts(device, effectPipelines.shafts!),
    });
    const targets = capture
      ? (this.shotTargets = this.ensureSceneTargets(this.shotTargets, out, depthEffects))
      : (this.viewTargets = this.ensureSceneTargets(this.viewTargets, out, depthEffects));

    this.syncWorldScene(camera, timeOfDay, time, scene, capture);
    const grassCandidates = this.writeFrameUniforms(
      camera,
      look,
      timeOfDay,
      time,
      scene,
      targets,
      low,
    );

    const encoder = device.createCommandEncoder();
    this.stampStarted = false;
    const skip = this.debug;
    const skipBloom = low || skip.has("bloom") || !this.post.hasBloom;
    const farWillDraw = this.shadows.shouldDrawFar(
      this.frameData,
      this.quality,
      capture,
      skip.has("shadow"),
    );

    this.encodeCullAndShadows(encoder, camera, grassCandidates, low, farWillDraw);

    const msaa = this.layouts.samples > 1;
    if (!depthEffects) {
      const main = encoder.beginRenderPass({
        colorAttachments: [{
          view: targets.colorView,
          resolveTarget: msaa ? targets.resolveView : undefined,
          loadOp: "clear",
          storeOp: msaa ? "discard" : "store",
          clearValue: { r: 0, g: 0, b: 0, a: 1 },
        }],
        depthStencilAttachment: {
          view: targets.depthView,
          depthClearValue: 1,
          depthLoadOp: "clear",
          depthStoreOp: "discard",
        },
      });
      this.drawOpaque(main);
      this.drawTransparent(main, scene, null);
      main.end();
    } else {
      const opaque = encoder.beginRenderPass({
        colorAttachments: [{
          view: targets.colorView,
          resolveTarget: msaa ? targets.opaqueView! : undefined,
          loadOp: "clear",
          storeOp: "store",
          clearValue: { r: 0, g: 0, b: 0, a: 1 },
        }],
        depthStencilAttachment: {
          view: targets.depthView,
          depthClearValue: 1,
          depthLoadOp: "clear",
          depthStoreOp: "store",
        },
      });
      this.drawOpaque(opaque);
      opaque.end();
      if (!msaa) {
        encoder.copyTextureToTexture(
          { texture: targets.resolve },
          { texture: targets.opaque! },
          [targets.width, targets.height],
        );
      }

      if (!skip.has("depthdown")) {
        depthEffects.depthDown.draw(
          encoder,
          targets.halfView!,
          targets.depthView,
          this.plainFrameBindGroup,
        );
      }
      if (!skip.has("ao") && targets.ao) {
        depthEffects.ao.draw(
          encoder,
          targets.ao,
          this.plainFrameBindGroup,
          this.quality === "high",
        );
      } else if (targets.ao) {
        encoder.beginRenderPass({
          colorAttachments: [{
            view: targets.ao.out,
            loadOp: "clear",
            storeOp: "store",
            clearValue: { r: 1, g: 1, b: 1, a: 1 },
          }],
        }).end();
      }
      if (!skip.has("shafts") && targets.shafts) {
        depthEffects.shafts.draw(
          encoder,
          targets.shafts,
          targets.halfView!,
          this.frameBindGroup,
          this.quality === "high",
        );
      }

      const trans = encoder.beginRenderPass({
        colorAttachments: [{
          view: targets.colorView,
          resolveTarget: msaa ? targets.resolveView : undefined,
          loadOp: "load",
          storeOp: msaa ? "discard" : "store",
        }],
        depthStencilAttachment: {
          view: targets.depthView,
          depthReadOnly: true,
        },
      });
      this.drawTransparent(trans, scene, targets.scene);
      trans.end();

      if (!skip.has("shafts") && targets.shafts) {
        depthEffects.shafts.composite(
          encoder,
          targets.resolveView,
          targets.shafts,
          targets.halfView!,
          this.plainFrameBindGroup,
        );
      }
    }

    if (!skipBloom) this.post.drawBloom(encoder, this.plainFrameBindGroup, targets.bloom);

    const postPass = encoder.beginRenderPass({
      colorAttachments: [{
        view: out.view,
        loadOp: "clear",
        storeOp: "store",
        clearValue: { r: 0, g: 0, b: 0, a: 1 },
      }],
      timestampWrites: this.timer?.writes(1),
    });
    this.post.draw(postPass, this.plainFrameBindGroup, targets.post, out.format);
    postPass.end();

    this.timer?.resolve(encoder);
    device.queue.submit([encoder.finish()]);
    this.timer?.read((ms) => (this.stats.gpuMs = ms));
  }

  capture(width: number, height: number, draw: (target: RenderTarget) => void): Promise<Capture> {
    return this.captureReadback.capture(this.device, width, height, draw);
  }

  private syncWorldScene(
    camera: Camera,
    timeOfDay: number,
    time: number,
    scene: SceneState,
    capture: boolean,
  ) {
    this.water.updateFlow(scene.flow);
    this.terrain.setBlocks(scene.blocks);
    this.stats.chunksRebuilt = capture
      ? this.terrain.update(camera.target[0], camera.target[2], Infinity, Infinity)
      : this.terrain.update(camera.target[0], camera.target[2]);
    this.stats.terrainQuads = this.terrain.totalQuads;
    this.surface.update();
    const fieldStart = performance.now();
    this.fieldmap.update(this.surface, scene.props, scene.tick);
    this.stats.fieldMapMs = performance.now() - fieldStart;
    this.cropLooks.update(scene.crops, scene.cropsVersion, scene.catalog);
    this.crops?.update(this.cropLooks.blades, this.cropLooks.version);
    if (this.models) {
      this.bodies.instances.clear();
      this.decals?.clear();
      buildBodies(
        scene.agents,
        time,
        this.bodies.instances,
        this.bodyModels,
        scene.catalog,
        this.decals ?? undefined,
        scene.animals,
        scene.weather.rain,
        scene.fires,
        timeOfDay,
      );
      buildAnimals(scene.animals, time, this.bodies.instances, this.faunaModels, scene.catalog);
      buildFish(scene.schools, this.world, time, this.bodies.instances, this.fishModels);
      if (scene.objects) {
        buildObjects(scene.objects, scene.bodies, this.bodies.instances, this.floraModels);
      }
      this.models.upload(this.bodies);
      this.decals?.upload();
      this.updateFlora(scene, time);
    }
    this.stats.bodyInstances = this.bodies.instances.count;
    this.stats.floraInstances = this.flora.instances.count + this.groundCover.instances.count;
    this.stats.estVramMB = this.estimateVramMB();
    this.particles?.update(
      scene.objects,
      scene.bodies,
      scene.agents,
      scene.catalog,
      scene.fires,
      time,
    );
  }

  private writeFrameUniforms(
    camera: Camera,
    look: Look,
    timeOfDay: number,
    time: number,
    scene: SceneState,
    targets: SceneTargets,
    low: boolean,
  ): number {
    const fd = this.frameData;
    camera.update(targets.width / targets.height);
    fd.set(camera.viewProj, F.viewProj);
    fd.set(camera.invViewProj, F.invViewProj);
    fd.set(camera.eye, F.cameraPos);
    fd[F.cameraPos + 3] = time;
    applyLook(fd, look, timeOfDay, scene.day, scene.weather);
    fd[F.extra + 2] = SEA_LEVEL;
    this.lightField.update(scene.light, camera.target[0], camera.target[2]);
    fd[F.lightOrigin] = this.lightField.originX;
    fd[F.lightOrigin + 1] = this.lightField.originZ;
    fd[F.lightOrigin + 2] = 1 / this.lightField.window;
    fd[F.lightOrigin + 3] = 1 / this.lightField.window;
    fd[F.extra + 3] = scene.light?.lit ? 1 : 0;
    fd[F.weather + 2] = scene.tick - scene.cropsTick;
    if (low || this.debug.has("bloom")) fd[F.weather + 3] = 0;
    fd[F.qualityParams] = low ? 0 : this.quality === "medium" ? 1 : 2;
    fd[F.qualityParams + 1] = !low && !this.debug.has("shadow") ? 1 : 0;
    fd[F.qualityParams + 2] = scene.seed % 1024;
    fd[F.weather2] = scene.weather.rain ?? 0;
    fd[F.weather2 + 1] = scene.weather.wetness ?? 0;
    fd[F.weather2 + 2] = scene.weather.mist ?? 0;
    fd[F.weather2 + 3] = scene.weather.windSpeed ?? 0.4;

    frustumPlanes(this.planes, camera.viewProj);
    this.shadows.updateMatrices(fd, camera.target, camera.distance, this.quality);

    const density = Math.min(1, Math.max(0.05, this.grassDensity));
    const bladesPerBlock = Math.max(1, Math.round(look.bladesPerBlock * density));
    fd[F.grass + 1] *= Math.sqrt(look.bladesPerBlock / bladesPerBlock);
    fd[F.grass + 2] = bladesPerBlock;
    fd[F.grassCenter] = Math.floor(camera.eye[0]);
    fd[F.grassCenter + 1] = Math.floor(camera.eye[2]);
    fd[F.grassCenter + 2] = camera.worldSize[0];
    fd[F.grassCenter + 3] = camera.worldSize[1];
    fd[F.depthParams] = CAMERA_NEAR;
    fd[F.depthParams + 1] = CAMERA_FAR;
    fd[F.depthParams + 2] = 1 / targets.width;
    fd[F.depthParams + 3] = 1 / targets.height;

    const grassCandidates = GrassRenderer.candidates(
      fd,
      camera.worldSize[0],
      camera.worldSize[1],
      bladesPerBlock,
      this.lightweightTier,
    );
    this.stats.grassBlades = grassCandidates;
    this.pushers.fill(fd, scene.agents, scene.animals, scene.bodies, camera.target);
    this.device.queue.writeBuffer(this.frameBuffer, 0, fd);
    if (!low) this.shadows.uploadFarUniforms(fd);
    return grassCandidates;
  }

  private encodeCullAndShadows(
    encoder: GPUCommandEncoder,
    camera: Camera,
    grassCandidates: number,
    low: boolean,
    farWillDraw: boolean,
  ) {
    const skip = this.debug;
    const lodDist = LOD_DISTANCES[this.quality];
    if (!skip.has("props") && this.models) {
      const cull = encoder.beginComputePass({
        label: "models-cull",
        timestampWrites: this.firstStamp() as GPUComputePassTimestampWrites | undefined,
      });
      this.models.cull(cull, this.flora, 0, this.planes, camera.eye, lodDist);
      this.models.cull(cull, this.flora, 1, this.shadows.nearPlanes, camera.eye, 0);
      if (farWillDraw) {
        this.models.cull(cull, this.flora, 2, this.shadows.farPlanes, camera.eye, 0);
      }
      this.models.cull(cull, this.groundCover, 0, this.planes, camera.eye, lodDist);
      cull.end();
    }

    const shadowPass = encoder.beginRenderPass({
      colorAttachments: [],
      depthStencilAttachment: {
        view: this.shadows.nearView,
        depthClearValue: 1,
        depthLoadOp: "clear",
        depthStoreOp: "store",
      },
      timestampWrites: this.firstStamp(),
    });
    shadowPass.setBindGroup(0, this.plainFrameBindGroup);
    if (!skip.has("shadow")) {
      this.terrain.drawShadow(shadowPass, this.shadows.nearPlanes);
      this.models?.drawShadow(shadowPass, this.bodies);
      if (!skip.has("props")) this.models?.drawShadow(shadowPass, this.flora, 1);
    }
    shadowPass.end();

    if (!low && farWillDraw) {
      this.shadows.markFarDrawn(this.frameData);
      const farPass = encoder.beginRenderPass({
        colorAttachments: [],
        depthStencilAttachment: {
          view: this.shadows.farView,
          depthClearValue: 1,
          depthLoadOp: "clear",
          depthStoreOp: "store",
        },
      });
      farPass.setBindGroup(0, this.shadows.farFrameBindGroup);
      if (!skip.has("shadow")) {
        this.terrain.drawShadow(farPass, this.shadows.farPlanes);
        if (!skip.has("props")) this.models?.drawShadow(farPass, this.flora, 2);
      }
      farPass.end();
    }

    if (!skip.has("grass")) this.grass.cull(encoder, this.frameBindGroup, grassCandidates);
  }

  private drawOpaque(pass: GPURenderPassEncoder) {
    const skip = this.debug;
    pass.setBindGroup(0, this.frameBindGroup);
    if (!skip.has("terrain")) this.terrain.draw(pass, this.planes);
    if (!skip.has("bodies")) {
      this.models?.draw(pass, this.bodies);
      this.decals?.draw(pass);
    }
    if (!skip.has("props")) {
      this.models?.draw(pass, this.flora);
      this.models?.draw(pass, this.groundCover);
    }
    this.crops?.draw(pass);
    if (!skip.has("grass")) this.grass.draw(pass);
    if (!skip.has("sky")) this.sky.draw(pass, this.plainFrameBindGroup);
  }

  private drawTransparent(
    pass: GPURenderPassEncoder,
    scene: SceneState,
    sceneGroup: GPUBindGroup | null,
  ) {
    const skip = this.debug;
    pass.setBindGroup(0, this.frameBindGroup);
    if (!skip.has("water")) {
      this.water.draw(pass, this.planes, sceneGroup, this.quality === "high");
    }
    if (!skip.has("rain") && (scene.weather.rain ?? 0) >= 0.01) {
      this.rain?.drawDrops(pass, this.plainFrameBindGroup, this.quality);
      pass.setBindGroup(0, this.frameBindGroup);
    }
    if (!skip.has("fire")) this.particles?.draw(pass);
    if (!skip.has("life")) this.life?.draw(pass, this.quality);
  }

  private updateFlora(scene: SceneState, time: number) {
    const props = scene.props;
    if (!props) return;
    const looks = this.cropLooks;
    const age = scene.tick - scene.cropsTick;
    const stale = props.version !== this.floraVersion ||
      looks.version !== this.cropLooksVersion ||
      (time - this.floraBuiltAt > 2 &&
        (anyGrowing(props, scene.tick) || looks.growing(scene.crops, age)));
    if (!stale) return;
    this.floraVersion = props.version;
    this.cropLooksVersion = looks.version;
    this.floraBuiltAt = time;
    buildProps(
      props,
      this.world,
      scene.tick,
      this.flora.instances,
      this.groundCover.instances,
      this.floraModels,
      { data: scene.crops, looks, age },
    );
    this.models?.upload(this.flora);
    this.models?.upload(this.groundCover);
  }

  compileScenePipelines(): Promise<void> {
    if (this.sceneCompile) return this.sceneCompile;
    const run = this.runScenePipelines();
    this.sceneCompile = run;
    run.catch(() => {
      if (this.sceneCompile === run) this.sceneCompile = null;
    });
    return run;
  }

  compileQualityPipelines(outputFormats: readonly GPUTextureFormat[] = []): Promise<void> {
    if (this.qualityCompile) {
      return this.qualityCompile.then(() =>
        this.destroyed || !outputFormats.length
          ? undefined
          : Promise.all(outputFormats.map((format) => this.post.precompile(format))).then(() => {})
      );
    }
    const run = this.runQualityPipelines(outputFormats);
    this.qualityCompile = run;
    run.catch(() => {
      if (this.qualityCompile === run) this.qualityCompile = null;
    });
    return run;
  }

  compileDeferredPipelines(outputFormats: readonly GPUTextureFormat[]): Promise<void> {
    return Promise.all([
      this.compileScenePipelines(),
      this.compileQualityPipelines(outputFormats),
    ]).then(() => {});
  }

  private async runScenePipelines(): Promise<void> {
    const compiled = this.compiled;
    await Promise.all([
      compiled.models ??
        compileModels(this.device, compiled.layouts).then((p) => (compiled.models = p)),
      compiled.decals ??
        compileDecals(this.device, compiled.layouts).then((p) => (compiled.decals = p)),
      compiled.crops ??
        compileCrops(this.device, compiled.layouts).then((p) => (compiled.crops = p)),
      compiled.particles ??
        compileParticles(this.device, compiled.layouts).then((p) => (compiled.particles = p)),
      compiled.rain ??
        compileRain(this.device, compiled.layouts).then((p) => (compiled.rain = p)),
      compiled.life ??
        compileLife(this.device, compiled.layouts).then((p) => (compiled.life = p)),
    ]);
    if (this.destroyed) return;
    if (compiled.models && !this.models) {
      this.models = new ModelRenderer(this.device, this.library, compiled.models);
      if (this.flora.instances.count) this.models.upload(this.flora);
      if (this.groundCover.instances.count) this.models.upload(this.groundCover);
    }
    if (compiled.decals && !this.decals) {
      this.decals = new FloatseeDecals(this.device, compiled.decals);
    }
    if (compiled.crops && !this.crops) this.crops = new CropRenderer(this.device, compiled.crops);
    if (compiled.particles && !this.particles) {
      this.particles = new ParticleRenderer(this.device, compiled.particles);
    }
    if (compiled.rain && !this.rain) {
      this.rain = new RainRenderer(this.device, this.surface, compiled.rain);
    }
    if (compiled.life && !this.life) {
      this.life = new LifeRenderer(this.device, this.surface, compiled.life);
    }
  }

  private async runQualityPipelines(outputFormats: readonly GPUTextureFormat[]): Promise<void> {
    const compiled = this.compiled;
    const { water } = compiled;
    const high = true;
    await Promise.all([
      water.columns.compileRest(),
      water.ocean.compileRest(),
      this.post.compileBloom(),
      compiled.depthDown ??
        compileDepthDown(this.device, compiled.layouts).then((p) => (compiled.depthDown = p)),
      compiled.ao
        ? compiled.ao.march.compileRest()
        : compileAo(this.device, compiled.layouts, high).then((p) => {
          compiled.ao = p;
          return p.march.compileRest();
        }),
      compiled.shafts
        ? compiled.shafts.march.compileRest()
        : compileShafts(this.device, compiled.layouts, high).then((p) => {
          compiled.shafts = p;
          return p.march.compileRest();
        }),
      ...outputFormats.map((format) => this.post.precompile(format)),
    ]);
  }

  private estimateVramMB(): number {
    const w = this.world.sizeX;
    const d = this.world.sizeZ;
    const light = this.lightField.bytes;
    const shadow = this.shadows.bytes;
    const fieldmap = w * d * 2;
    const surface = w * d * 8;
    const terrain = this.terrain.totalQuads * 56;
    const grass = ((this.lightweightTier ? MAX_BLADES_LIGHT : MAX_BLADES) + 32768) * 32;
    return (light + shadow + fieldmap + surface + terrain + grass) / (1024 * 1024);
  }

  private firstStamp() {
    if (this.stampStarted) return undefined;
    this.stampStarted = true;
    return this.timer?.writes(0);
  }

  private ensureSceneTargets(
    existing: SceneTargets | null,
    { width, height }: RenderTarget,
    depthEffects: DepthEffects | null,
  ): SceneTargets {
    const wantEffects = depthEffects !== null;
    if (
      existing &&
      existing.width === width &&
      existing.height === height &&
      existing.quality === this.quality &&
      (existing.scene !== null) === wantEffects
    ) {
      return existing;
    }
    existing?.destroy();
    return new SceneTargets(
      this.device,
      this.layouts,
      this.post,
      this.sceneSampler,
      depthEffects,
      width,
      height,
      this.quality,
    );
  }
}
