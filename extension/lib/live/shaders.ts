/**
 * WGSL for the live upscale: an Anime4K 0.9-style pipeline (the classic, weight-free version),
 * not the CNN variants. Four full-screen passes at output resolution:
 *
 *   1. upscale   Catmull-Rom from the video frame (9 bilinear taps), luma in alpha
 *   2. push      thin dark lines: pull a pixel toward the lighter side of a 3×3 edge
 *   3. gradient  Sobel on luma, stored as 1 − |∇| in alpha
 *   4. refine    the same kernels keyed on 1 − |∇|: pixels move toward the flatter side,
 *                which re-sharpens the edges the bicubic softened
 *
 * Everything runs in the video's gamma space (like Anime4K), 16-bit float in between.
 */

const COMMON = /* wgsl */ `
struct Params {
  outSize: vec2f,
  push: f32,
  refine: f32,
};

@vertex
fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  var p = array<vec2f, 3>(vec2f(-1.0, -3.0), vec2f(-1.0, 1.0), vec2f(3.0, 1.0));
  return vec4f(p[i], 0.0, 1.0);
}

fn luma(c: vec3f) -> f32 {
  return dot(c, vec3f(0.299, 0.587, 0.114));
}
`;

export const UPSCALE_WGSL = /* wgsl */ `
${COMMON}
@group(0) @binding(0) var src: texture_external;
@group(0) @binding(1) var smp: sampler;
@group(0) @binding(2) var<uniform> u: Params;

fn tap(uv: vec2f) -> vec3f {
  return textureSampleBaseClampToEdge(src, smp, uv).rgb;
}

@fragment
fn upscale(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let size = vec2f(textureDimensions(src));
  let sp = pos.xy / u.outSize * size;
  let t1 = floor(sp - 0.5) + 0.5;
  let f = sp - t1;
  let w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  let w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  let w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  let w3 = f * f * (-0.5 + 0.5 * f);
  let w12 = w1 + w2;
  let p0 = (t1 - 1.0) / size;
  let p3 = (t1 + 2.0) / size;
  let p12 = (t1 + w2 / w12) / size;
  var c = tap(vec2f(p0.x, p0.y)) * w0.x * w0.y
        + tap(vec2f(p12.x, p0.y)) * w12.x * w0.y
        + tap(vec2f(p3.x, p0.y)) * w3.x * w0.y
        + tap(vec2f(p0.x, p12.y)) * w0.x * w12.y
        + tap(vec2f(p12.x, p12.y)) * w12.x * w12.y
        + tap(vec2f(p3.x, p12.y)) * w3.x * w12.y
        + tap(vec2f(p0.x, p3.y)) * w0.x * w3.y
        + tap(vec2f(p12.x, p3.y)) * w12.x * w3.y
        + tap(vec2f(p3.x, p3.y)) * w3.x * w3.y;
  c = clamp(c, vec3f(0.0), vec3f(1.0));
  return vec4f(c, luma(c));
}
`;

/** 3×3 neighbourhood reads shared by push, gradient and refine. */
const NEIGHBOURS = /* wgsl */ `
@group(0) @binding(0) var tex: texture_2d<f32>;
@group(0) @binding(1) var<uniform> u: Params;

fn at(p: vec2i) -> vec4f {
  let last = vec2i(textureDimensions(tex)) - 1;
  return textureLoad(tex, clamp(p, vec2i(0), last), 0);
}

fn max3(a: f32, b: f32, c: f32) -> f32 { return max(max(a, b), c); }
fn min3(a: f32, b: f32, c: f32) -> f32 { return min(min(a, b), c); }

// Blend the centre toward the average of a, b, c; keep it if its key (alpha) beats the best so far.
fn candidate(best: vec4f, mc: vec4f, a: vec4f, b: vec4f, c: vec4f, s: f32) -> vec4f {
  let n = mix(mc, (a + b + c) / 3.0, s);
  return select(best, n, n.a > best.a);
}

// The eight Anime4K kernels (four edges, four corners), each tried in both directions.
// "Light" and "dark" refer to the key in alpha: luma for push, flatness for refine.
fn pushKernels(p: vec2i, s: f32) -> vec4f {
  let tl = at(p + vec2i(-1, -1)); let tc = at(p + vec2i(0, -1)); let tr = at(p + vec2i(1, -1));
  let ml = at(p + vec2i(-1, 0));  let mc = at(p);                 let mr = at(p + vec2i(1, 0));
  let bl = at(p + vec2i(-1, 1));  let bc = at(p + vec2i(0, 1));  let br = at(p + vec2i(1, 1));
  var best = mc;

  // 0 / 4: top row vs bottom row
  if (min3(tl.a, tc.a, tr.a) > mc.a && min3(tl.a, tc.a, tr.a) > max3(bl.a, bc.a, br.a)) {
    best = candidate(best, mc, tl, tc, tr, s);
  } else if (min3(bl.a, bc.a, br.a) > mc.a && min3(bl.a, bc.a, br.a) > max3(tl.a, tc.a, tr.a)) {
    best = candidate(best, mc, bl, bc, br, s);
  }
  // 1 / 5: top-right corner vs bottom-left corner
  if (min3(mr.a, tc.a, tr.a) > max3(mc.a, ml.a, bc.a)) {
    best = candidate(best, mc, mr, tc, tr, s);
  } else if (min3(bl.a, ml.a, bc.a) > max3(mc.a, mr.a, tc.a)) {
    best = candidate(best, mc, bl, ml, bc, s);
  }
  // 2 / 6: right column vs left column
  if (min3(mr.a, br.a, tr.a) > mc.a && min3(mr.a, br.a, tr.a) > max3(ml.a, tl.a, bl.a)) {
    best = candidate(best, mc, mr, br, tr, s);
  } else if (min3(ml.a, tl.a, bl.a) > mc.a && min3(ml.a, tl.a, bl.a) > max3(mr.a, br.a, tr.a)) {
    best = candidate(best, mc, ml, tl, bl, s);
  }
  // 3 / 7: bottom-right corner vs top-left corner
  if (min3(mr.a, br.a, bc.a) > max3(ml.a, mc.a, tc.a)) {
    best = candidate(best, mc, mr, br, bc, s);
  } else if (min3(tc.a, ml.a, tl.a) > max3(mc.a, mr.a, bc.a)) {
    best = candidate(best, mc, tc, ml, tl, s);
  }
  return best;
}
`;

export const PUSH_WGSL = /* wgsl */ `
${COMMON}
${NEIGHBOURS}
@fragment
fn push(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let c = pushKernels(vec2i(pos.xy), u.push);
  return vec4f(c.rgb, luma(c.rgb));
}
`;

export const GRADIENT_WGSL = /* wgsl */ `
${COMMON}
${NEIGHBOURS}
@fragment
fn gradient(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let p = vec2i(pos.xy);
  let tl = at(p + vec2i(-1, -1)).a; let tc = at(p + vec2i(0, -1)).a; let tr = at(p + vec2i(1, -1)).a;
  let ml = at(p + vec2i(-1, 0)).a;                                    let mr = at(p + vec2i(1, 0)).a;
  let bl = at(p + vec2i(-1, 1)).a;  let bc = at(p + vec2i(0, 1)).a;  let br = at(p + vec2i(1, 1)).a;
  let gx = (tr + 2.0 * mr + br) - (tl + 2.0 * ml + bl);
  let gy = (bl + 2.0 * bc + br) - (tl + 2.0 * tc + tr);
  let g = clamp(sqrt(gx * gx + gy * gy), 0.0, 1.0);
  return vec4f(at(p).rgb, 1.0 - g);
}
`;

export const REFINE_WGSL = /* wgsl */ `
${COMMON}
${NEIGHBOURS}
@fragment
fn refine(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let c = pushKernels(vec2i(pos.xy), u.refine);
  return vec4f(c.rgb, 1.0);
}
`;
