/// <reference types="@webgpu/types" />
/**
 * Experimental live upscale in the page: a WebGPU canvas laid exactly over the picture of the
 * site's <video>, redrawn on every new frame (requestVideoFrameCallback) through the
 * Anime4K-style passes in ./shaders.
 *
 * It only reads frames (importExternalTexture); it never touches `video.src` or the stream.
 * When frames can't be read (cross-origin/tainted, EME-protected, no WebGPU) it reports
 * "unavailable" instead of drawing anything.
 */
import { fitRect, outputSize, pLabel, strengths } from './geometry';
import { GRADIENT_WGSL, PUSH_WGSL, REFINE_WGSL, UPSCALE_WGSL } from './shaders';

export type LiveUnavailable = 'no-webgpu' | 'tainted' | 'protected' | 'no-video' | 'gpu-error';

export type LiveStatus =
  | { state: 'off' }
  | { state: 'starting' }
  | { state: 'on'; source: string; output: string }
  | { state: 'unavailable'; reason: LiveUnavailable; message: string };

const MESSAGES: Record<LiveUnavailable, string> = {
  'no-webgpu': 'Not available: this Chrome has no WebGPU.',
  tainted: 'Not available on this video: the site doesn’t let pages read its frames.',
  protected: 'Not available on this video: it’s DRM-protected.',
  'no-video': 'Not available: no playing video found.',
  'gpu-error': 'Stopped: the GPU reported an error. Toggle it again to retry.',
};

export const unavailable = (reason: LiveUnavailable): LiveStatus => ({ state: 'unavailable', reason, message: MESSAGES[reason] });

interface Gpu {
  device: GPUDevice;
  format: GPUTextureFormat;
  sampler: GPUSampler;
  upscale: GPURenderPipeline;
  push: GPURenderPipeline;
  gradient: GPURenderPipeline;
  refine: GPURenderPipeline;
}

let gpuPromise: Promise<Gpu | null> | null = null;

/** One device per page, created on first use. Dropped again if the device is lost. */
function getGpu(): Promise<Gpu | null> {
  gpuPromise ??= (async () => {
    if (!('gpu' in navigator)) return null;
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) return null;
    const device = await adapter.requestDevice();
    void device.lost.then(() => {
      gpuPromise = null;
    });
    const format = navigator.gpu.getPreferredCanvasFormat();
    // One explicit layout for the texture passes: with 'auto', a pass that doesn't read the
    // params (gradient) would drop binding 1 and the shared bind-group shape would break.
    const neighbours = device.createPipelineLayout({
      bindGroupLayouts: [
        device.createBindGroupLayout({
          entries: [
            { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'unfilterable-float' } },
            { binding: 1, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
          ],
        }),
      ],
    });
    const pipeline = (code: string, entry: string, target: GPUTextureFormat) => {
      const module = device.createShaderModule({ code });
      return device.createRenderPipeline({
        layout: entry === 'upscale' ? 'auto' : neighbours,
        vertex: { module, entryPoint: 'vs' },
        fragment: { module, entryPoint: entry, targets: [{ format: target }] },
        primitive: { topology: 'triangle-list' },
      });
    };
    return {
      device,
      format,
      sampler: device.createSampler({ magFilter: 'linear', minFilter: 'linear' }),
      upscale: pipeline(UPSCALE_WGSL, 'upscale', 'rgba16float'),
      push: pipeline(PUSH_WGSL, 'push', 'rgba16float'),
      gradient: pipeline(GRADIENT_WGSL, 'gradient', 'rgba16float'),
      refine: pipeline(REFINE_WGSL, 'refine', format),
    };
  })().catch(() => null);
  return gpuPromise;
}

interface Targets {
  width: number;
  height: number;
  a: GPUTexture;
  b: GPUTexture;
  params: GPUBuffer;
  pushGroup: GPUBindGroup;
  gradientGroup: GPUBindGroup;
  refineGroup: GPUBindGroup;
}

export class LiveUpscaler {
  private gpu: Gpu | null = null;
  private video: HTMLVideoElement | null = null;
  private container: HTMLElement | null = null;
  private frame: HTMLDivElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private context: GPUCanvasContext | null = null;
  private targets: Targets | null = null;
  private frameHandle: number | null = null;
  private resize: ResizeObserver | null = null;
  private run = 0;
  status: LiveStatus = { state: 'off' };

  constructor(private readonly onStatus: (s: LiveStatus) => void) {}

  get enabled(): boolean {
    return this.status.state === 'on' || this.status.state === 'starting';
  }

  /** Turn on for this video, or re-point to a new one (SPA navigation). */
  async start(video: HTMLVideoElement | null, container: HTMLElement | null): Promise<void> {
    this.teardown();
    const run = ++this.run;
    if (!video || !container) return this.report(unavailable('no-video'));
    this.report({ state: 'starting' });
    if (video.mediaKeys) return this.report(unavailable('protected'));
    const gpu = await getGpu();
    if (run !== this.run) return;
    if (!gpu) return this.report(unavailable('no-webgpu'));
    if (!(await hasFrame(video)) || run !== this.run) return run === this.run ? this.report(unavailable('no-video')) : undefined;
    try {
      gpu.device.importExternalTexture({ source: video });
    } catch (e) {
      return this.report(unavailable(e instanceof DOMException && e.name === 'SecurityError' ? 'tainted' : 'gpu-error'));
    }
    gpu.device.onuncapturederror = (ev) => {
      console.warn('GRABBR live upscale:', ev.error.message);
      this.fail('gpu-error');
    };
    void gpu.device.lost.then(() => run === this.run && this.fail('gpu-error'));
    this.gpu = gpu;
    this.video = video;
    this.container = container;
    this.mountCanvas();
    this.layout();
    this.draw();
    this.schedule();
  }

  stop(): void {
    this.run++;
    this.teardown();
    this.report({ state: 'off' });
  }

  private report(s: LiveStatus): void {
    if (JSON.stringify(s) === JSON.stringify(this.status)) return;
    this.status = s;
    this.onStatus(s);
  }

  private fail(reason: LiveUnavailable): void {
    this.run++;
    this.teardown();
    this.report(unavailable(reason));
  }

  private mountCanvas(): void {
    // A clipping frame over the video element's box (object-fit: cover overflows it), with the
    // canvas at the picture's rect inside. It's appended right after the video inside the site's
    // video layer (see content.tsx), so z-index 1 only lifts it above the <video>; captions and
    // controls live in higher layers. Inline !important so page CSS can't restyle it.
    const important = (el: HTMLElement, styles: Record<string, string>) => {
      for (const [k, v] of Object.entries(styles)) el.style.setProperty(k, v, 'important');
    };
    const frame = document.createElement('div');
    frame.dataset.grabbrLive = '';
    frame.setAttribute('aria-hidden', 'true');
    important(frame, { position: 'absolute', 'z-index': '1', overflow: 'hidden', 'pointer-events': 'none', margin: '0', padding: '0', border: '0' });
    const canvas = document.createElement('canvas');
    important(canvas, { position: 'absolute', margin: '0', padding: '0', border: '0', background: '#000' });
    frame.append(canvas);
    if (this.video!.parentElement === this.container) this.video!.after(frame);
    else this.container!.append(frame);
    this.frame = frame;
    const context = canvas.getContext('webgpu');
    if (!context) return this.fail('no-webgpu');
    context.configure({ device: this.gpu!.device, format: this.gpu!.format, alphaMode: 'opaque' });
    this.canvas = canvas;
    this.context = context;
    this.resize = new ResizeObserver(() => {
      this.layout();
      if (this.video?.paused) this.draw();
    });
    this.resize.observe(this.video!);
    this.resize.observe(this.container!);
    // Adaptive streams change resolution mid-play: same element size, new videoWidth.
    this.video!.addEventListener('resize', this.onVideoResize);
  }

  private onVideoResize = (): void => {
    this.layout();
    if (this.video?.paused) this.draw();
  };

  /** Put the canvas over the letterboxed picture and size its backing store. */
  private layout(): void {
    const { video, container, frame, canvas, gpu } = this;
    if (!video || !container || !frame || !canvas || !gpu) return;
    const c = container.getBoundingClientRect();
    const v = video.getBoundingClientRect();
    const pic = fitRect({ width: v.width, height: v.height }, video.videoWidth, video.videoHeight, getComputedStyle(video).objectFit);
    const place = (el: HTMLElement, r: { left: number; top: number; width: number; height: number }) => {
      for (const k of ['left', 'top', 'width', 'height'] as const) el.style.setProperty(k, `${r[k]}px`, 'important');
    };
    place(frame, { left: v.left - c.left, top: v.top - c.top, width: v.width, height: v.height });
    place(canvas, pic);
    const out = outputSize(pic, devicePixelRatio || 1, { width: video.videoWidth, height: video.videoHeight });
    if (canvas.width !== out.width || canvas.height !== out.height) {
      canvas.width = out.width;
      canvas.height = out.height;
    }
    if (!this.targets || this.targets.width !== out.width || this.targets.height !== out.height) this.makeTargets(out.width, out.height, out.scale);
    this.report({ state: 'on', source: pLabel(video.videoWidth, video.videoHeight), output: pLabel(out.width, out.height) });
  }

  private makeTargets(width: number, height: number, scale: number): void {
    const { device } = this.gpu!;
    this.destroyTargets();
    const tex = () => device.createTexture({ size: [width, height], format: 'rgba16float', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
    const a = tex();
    const b = tex();
    const s = strengths(scale);
    const params = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(params, 0, new Float32Array([width, height, s.push, s.refine]));
    const group = (pipeline: GPURenderPipeline, texture: GPUTexture) =>
      device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: texture.createView() },
          { binding: 1, resource: { buffer: params } },
        ],
      });
    const { push, gradient, refine } = this.gpu!;
    // upscale → a, push a → b, gradient b → a, refine a → canvas
    this.targets = { width, height, a, b, params, pushGroup: group(push, a), gradientGroup: group(gradient, b), refineGroup: group(refine, a) };
  }

  private draw(): void {
    const { gpu, video, context, targets } = this;
    if (!gpu || !video || !context || !targets || video.readyState < 2) return;
    let frame: GPUExternalTexture;
    try {
      frame = gpu.device.importExternalTexture({ source: video });
    } catch (e) {
      return this.fail(e instanceof DOMException && e.name === 'SecurityError' ? 'tainted' : 'gpu-error');
    }
    const upscaleGroup = gpu.device.createBindGroup({
      layout: gpu.upscale.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: frame },
        { binding: 1, resource: gpu.sampler },
        { binding: 2, resource: { buffer: targets.params } },
      ],
    });
    const encoder = gpu.device.createCommandEncoder();
    const pass = (pipeline: GPURenderPipeline, group: GPUBindGroup, view: GPUTextureView) => {
      const p = encoder.beginRenderPass({ colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }] });
      p.setPipeline(pipeline);
      p.setBindGroup(0, group);
      p.draw(3);
      p.end();
    };
    pass(gpu.upscale, upscaleGroup, targets.a.createView());
    pass(gpu.push, targets.pushGroup, targets.b.createView());
    pass(gpu.gradient, targets.gradientGroup, targets.a.createView());
    pass(gpu.refine, targets.refineGroup, context.getCurrentTexture().createView());
    gpu.device.queue.submit([encoder.finish()]);
  }

  private schedule(): void {
    const video = this.video;
    if (!video) return;
    const run = this.run;
    this.frameHandle = video.requestVideoFrameCallback(() => {
      if (run !== this.run) return;
      this.draw();
      this.schedule();
    });
  }

  private destroyTargets(): void {
    if (!this.targets) return;
    this.targets.a.destroy();
    this.targets.b.destroy();
    this.targets.params.destroy();
    this.targets = null;
  }

  private teardown(): void {
    if (this.frameHandle !== null) this.video?.cancelVideoFrameCallback(this.frameHandle);
    this.frameHandle = null;
    this.resize?.disconnect();
    this.resize = null;
    this.video?.removeEventListener('resize', this.onVideoResize);
    this.context?.unconfigure();
    this.context = null;
    this.frame?.remove();
    this.frame = null;
    this.canvas = null;
    this.destroyTargets();
    this.video = null;
    this.container = null;
  }
}

/** Resolves once the video has a decoded frame (or false after 5 s). */
function hasFrame(video: HTMLVideoElement): Promise<boolean> {
  if (video.readyState >= 2 && video.videoWidth > 0) return Promise.resolve(true);
  return new Promise((resolve) => {
    const done = (ok: boolean) => {
      video.removeEventListener('loadeddata', onData);
      clearTimeout(timer);
      resolve(ok);
    };
    const onData = () => done(video.videoWidth > 0);
    const timer = setTimeout(() => done(false), 5000);
    video.addEventListener('loadeddata', onData);
  });
}
