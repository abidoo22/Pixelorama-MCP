/**
 * Procedural Game Art Helpers
 *
 * Tools for fast, game-ready pixel art workflows: outlines, color ramp generation,
 * mirroring/symmetry, and dithering patterns.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { sendCommand } from "../bridge/pixelorama_client.js";
import { coerceInt, coerceFloat, coerceBool, safeJsonArray, layerHandleSchema, frameRangeFields } from "../utils/schema_helpers.js";

// OKLab / OKLCH helpers for perceptually uniform hue-shifted pixel-art ramps
function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}
function linearToSrgb(c: number): number {
  const cl = Math.max(0, Math.min(1, c));
  return cl <= 0.0031308 ? 12.92 * cl : 1.055 * Math.pow(cl, 1 / 2.4) - 0.055;
}
function hexToRgb(hex: string): { r: number; g: number; b: number } | null {
  const clean = hex.replace("#", "").trim();
  if (!/^[0-9a-fA-F]{3}$|^[0-9a-fA-F]{6}$|^[0-9a-fA-F]{8}$/.test(clean)) {
    return null;
  }
  const full = clean.length === 3 ? clean.split("").map((ch) => ch + ch).join("") : clean.slice(0, 6);
  const num = parseInt(full, 16);
  return { r: (num >> 16) & 255, g: (num >> 8) & 255, b: num & 255 };
}
function rgbToHex(r: number, g: number, b: number): string {
  const clR = Math.max(0, Math.min(255, Math.round(r)));
  const clG = Math.max(0, Math.min(255, Math.round(g)));
  const clB = Math.max(0, Math.min(255, Math.round(b)));
  return "#" + ((1 << 24) | (clR << 16) | (clG << 8) | clB).toString(16).slice(1);
}
function rgbToOklab(r8: number, g8: number, b8: number): [number, number, number] {
  const r = srgbToLinear(r8 / 255);
  const g = srgbToLinear(g8 / 255);
  const b = srgbToLinear(b8 / 255);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}
function oklabToHex(L: number, a: number, b: number): string {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;
  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;
  const r = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const g = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const bl = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;
  return rgbToHex(linearToSrgb(r) * 255, linearToSrgb(g) * 255, linearToSrgb(bl) * 255);
}

function generateOklchRamp(
  baseHex: string,
  steps = 5,
  lightMode: "warm_light_cool_shadow" | "cool_light_warm_shadow" | "neutral" = "warm_light_cool_shadow",
  hueShiftStrength = 0.35,
  minLuminanceStep = 0.08
): Array<{ role: string; hex: string; L: number }> {
  const clampedSteps = Math.max(3, Math.min(9, Math.round(steps)));
  const parsedRgb = hexToRgb(baseHex);
  if (!parsedRgb) {
    throw new Error(`Invalid base_color "${baseHex}". Expected hex like '#e74c3c' or '#f00'.`);
  }
  const { r, g, b } = parsedRgb;
  const [rawL, a, ob] = rgbToOklab(r, g, b);
  const baseL = Math.max(0.2, Math.min(0.85, rawL));
  const baseC = Math.hypot(a, ob);
  const baseH = Math.atan2(ob, a);

  const deg = (d: number) => (d * Math.PI) / 180;
  const hiPole = lightMode === "cool_light_warm_shadow" ? deg(215) : lightMode === "neutral" ? baseH : deg(85);
  const loPole = lightMode === "cool_light_warm_shadow" ? deg(25) : lightMode === "neutral" ? baseH : deg(275);
  const midIdx = Math.floor(clampedSteps / 2);

  const wrapPi = (x: number) => {
    const v = ((x + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
    return v;
  };

  const results: Array<{ role: string; hex: string; L: number }> = [];
  for (let i = 0; i < clampedSteps; i++) {
    const delta = i - midIdx;
    const norm = delta / Math.max(1, (clampedSteps - 1) * 0.5);
    let targetL = baseL;
    if (delta < 0) {
      const spanLo = Math.max(minLuminanceStep * midIdx, baseL - 0.14);
      targetL = baseL + (delta / midIdx) * spanLo;
    } else if (delta > 0) {
      const hiSteps = Math.max(1, clampedSteps - 1 - midIdx);
      const spanHi = Math.max(minLuminanceStep * hiSteps, 0.94 - baseL);
      targetL = baseL + (delta / hiSteps) * spanHi;
    }
    targetL = Math.max(0.12, Math.min(0.96, targetL));

    let targetH = baseH;
    if (lightMode !== "neutral" && delta !== 0) {
      const pole = delta > 0 ? hiPole : loPole;
      const diff = wrapPi(pole - baseH);
      const maxShift = deg(42) * hueShiftStrength * Math.abs(norm);
      targetH = baseH + Math.max(-maxShift, Math.min(maxShift, diff * 0.45 * hueShiftStrength * Math.abs(norm)));
    }

    const chromaMul = delta > 0 ? 1 - 0.42 * Math.abs(norm) : delta < 0 ? 1 - 0.15 * Math.abs(norm) : 1;
    const targetC = Math.max(0, Math.min(0.32, baseC * chromaMul));
    const hex = i === midIdx ? rgbToHex(r, g, b) : oklabToHex(targetL, targetC * Math.cos(targetH), targetC * Math.sin(targetH));

    let role = `Tone ${i + 1}`;
    if (i === 0) role = "Deep Shadow";
    else if (i === clampedSteps - 1) role = "Highlight";
    else if (i === midIdx) role = "Base";
    else if (delta < 0) role = i === midIdx - 1 ? "Shadow" : `Dark Shadow ${i}`;
    else role = i === midIdx + 1 ? "Light" : `Bright Light ${i - midIdx}`;

    results.push({ role, hex, L: Math.round(targetL * 100) / 100 });
  }
  // Return highlight-first (brightest to darkest) to match pixel-art ramp convention
  return results.reverse();
}

export function registerProceduralTools(server: McpServer): void {
  server.tool(
    "apply_outline",
    "Generate a crisp pixel-art outline around non-transparent pixels on one or multiple frames. Supports 8-way ('full', default) or clean 4-way ('cardinal', avoids bulbous diagonal corners), solid or light-tinted selective outlining ('sel_out' with optional OKLab palette snapping), and non-destructive 'as_new_layer' output.",
    {
      color: z
        .string()
        .default("#000000")
        .describe("Outline hex color for style='solid' (e.g. '#000000' or '#1a1020')"),
      thickness: coerceInt(1, 4)
        .default(1)
        .describe("Outline thickness in pixels (1-4, default: 1)"),
      inside: coerceBool()
        .default(false)
        .describe("If true, replaces outer pixels of the sprite; if false, expands into transparent pixels around the sprite"),
      connectivity: z
        .enum(["full", "cardinal"])
        .default("full")
        .describe("Neighbor connectivity: 'full' (8-way including diagonal corners, default) or 'cardinal' (4-way N/S/E/W for cleaner pixel-art corners)"),
      style: z
        .enum(["solid", "sel_out"])
        .default("solid")
        .describe("'solid' (single outline color) or 'sel_out' (selective outline tinted from neighboring sprite pixels & light_dir in OKLab)"),
      light_dir: safeJsonArray(coerceFloat(-10, 10), 2)
        .optional()
        .describe("2D light direction vector [dx, dy] for style='sel_out' (default: [-0.7, -0.7] top-left)"),
      sel_out_darken: coerceFloat(0.1, 0.95)
        .default(0.55)
        .describe("Base darkening factor for style='sel_out' (0.1..0.95, default: 0.55)"),
      palette: z
        .string()
        .optional()
        .describe("Optional Pixelorama palette name (or 'active') to snap sel_out colors to"),
      as_new_layer: coerceBool()
        .default(false)
        .describe("If true, writes the outline onto a dedicated new layer above the target layer"),
      layer: layerHandleSchema,
      frame: coerceInt().optional().describe("Optional single target frame index (defaults to active frame when no batch selector is given)"),
      ...frameRangeFields,
    },
    async ({
      color,
      thickness,
      inside,
      connectivity,
      style,
      light_dir,
      sel_out_darken,
      palette,
      as_new_layer,
      layer,
      frame,
      frames,
      from_frame,
      to_frame,
      tag,
      all_frames,
    }) => {
      const params: Record<string, unknown> = { color, thickness, inside, connectivity, style, sel_out_darken, as_new_layer };
      if (light_dir !== undefined) params.light_dir = light_dir;
      if (palette !== undefined) params.palette = palette;
      if (layer !== undefined) params.layer = layer;
      if (frame !== undefined) params.frame = frame;
      if (frames !== undefined) params.frames = frames;
      if (from_frame !== undefined) params.from_frame = from_frame;
      if (to_frame !== undefined) params.to_frame = to_frame;
      if (tag !== undefined) params.tag = tag;
      if (all_frames !== undefined) params.all_frames = all_frames;
      const result = await sendCommand("apply_outline", params);
      if (result.success && result.data) {
        const count = result.data.frames_processed ?? 1;
        const frameLabel =
          count > 1
            ? `frames:[${(result.data.frames as number[]).join(",")}]`
            : `frame:${result.data.frame}`;
        return {
          content: [
            {
              type: "text" as const,
              text: `✅ Outline applied (${style}, ${connectivity}): ${result.data.outline_pixels} pixels (thickness: ${thickness}px, ${inside ? "inner" : "outer"}${as_new_layer ? `, new layer: ${result.data.outline_layer}` : ""}) on [${frameLabel}, layer:${result.data.layer}]`,
            },
          ],
        };
      }
      return { content: [{ type: "text" as const, text: `❌ ${result.error}` }] };
    }
  );

  server.tool(
    "mirror_layer",
    "Mirror or flip one or multiple animation frames (supports frames, from_frame/to_frame, tag, all_frames).",
    {
      axis: z
        .enum(["horizontal", "vertical"])
        .default("horizontal")
        .describe("Axis used when mode is 'flip': 'horizontal' or 'vertical'"),
      mode: z
        .enum(["flip", "mirror_left_to_right", "mirror_right_to_left", "mirror_top_to_bottom", "mirror_bottom_to_top"])
        .default("mirror_left_to_right")
        .describe("Operation mode: 'flip', 'mirror_left_to_right', 'mirror_right_to_left', 'mirror_top_to_bottom', or 'mirror_bottom_to_top'"),
      layer: layerHandleSchema,
      frame: coerceInt().optional().describe("Optional target frame index (defaults to active frame)"),
      ...frameRangeFields,
    },
    async ({ axis, mode, layer, frame, frames, from_frame, to_frame, tag, all_frames }) => {
      const params: Record<string, unknown> = { axis, mode };
      if (layer !== undefined) params.layer = layer;
      if (frame !== undefined) params.frame = frame;
      if (frames !== undefined) params.frames = frames;
      if (from_frame !== undefined) params.from_frame = from_frame;
      if (to_frame !== undefined) params.to_frame = to_frame;
      if (tag !== undefined) params.tag = tag;
      if (all_frames !== undefined) params.all_frames = all_frames;
      const result = await sendCommand("mirror_layer", params);
      return {
        content: [
          {
            type: "text" as const,
            text: result.success
              ? `✅ Mirrored (${mode}) across ${result.data?.frames_processed ?? 1} frame(s) on [frame:${result.data?.frame}, layer:${result.data?.layer}]`
              : `❌ ${result.error}`,
          },
        ],
      };
    }
  );

  server.tool(
    "generate_color_ramp",
    "Generate a perceptually uniform OKLCH hue-shifted pixel-art color ramp (3 to 9 steps) from a base color. Shifts highlights toward warm light and shadows toward cool violet/indigo (or inverse), guarantees readable luminance contrast steps, and can optionally append the generated swatches straight into the active Pixelorama palette.",
    {
      base_color: z.string().describe("Base hex color (e.g. '#e74c3c' for red armor, '#3498db' for blue tunic)"),
      steps: coerceInt(3, 9).default(5).describe("Number of ramp tones (3..9, default: 5)"),
      light_mode: z
        .enum(["warm_light_cool_shadow", "cool_light_warm_shadow", "neutral"])
        .default("warm_light_cool_shadow")
        .describe("Hue-shift direction: 'warm_light_cool_shadow' (default outdoor/classic), 'cool_light_warm_shadow' (moonlit/sci-fi), or 'neutral'"),
      hue_shift_strength: coerceFloat(0, 1)
        .default(0.35)
        .describe("Hue-shift intensity (0.0 = none, 0.35 = balanced, 1.0 = stylized strong shift)"),
      min_luminance_step: coerceFloat(0.02, 0.25)
        .default(0.08)
        .describe("Minimum OKLab luminance separation between adjacent ramp tones (default: 0.08)"),
      add_to_palette: coerceBool()
        .default(false)
        .describe("If true, appends all generated ramp colors to the active Pixelorama palette immediately"),
    },
    async ({ base_color, steps, light_mode, hue_shift_strength, min_luminance_step, add_to_palette }) => {
      let ramp: Array<{ role: string; hex: string; L: number }>;
      try {
        ramp = generateOklchRamp(base_color, steps, light_mode, hue_shift_strength, min_luminance_step);
      } catch (err) {
        return { content: [{ type: "text" as const, text: `❌ ${err instanceof Error ? err.message : String(err)}` }] };
      }
      let palNote = "";
      if (add_to_palette) {
        const res = await sendCommand("add_palette_color", { colors: ramp.map((r) => r.hex) });
        palNote = res.success
          ? `\n\n✅ Added ${res.data?.colors_added ?? ramp.length} swatch(es) to active palette "${res.data?.palette_name ?? ""}".`
          : `\n\n⚠️ Could not add to palette: ${res.error}`;
      }
      const rows = ramp.map((r) => `- **${r.role}**: \`${r.hex}\` (OKLab L=${r.L})`).join("\n");
      const text = `# OKLCH Hue-Shifted Color Ramp for ${base_color} (${steps} steps, ${light_mode})\n${rows}\n\nHex list: \`[${ramp.map((r) => `'${r.hex}'`).join(", ")}]\`${palNote}`;
      return { content: [{ type: "text" as const, text }] };
    }
  );

  server.tool(
    "apply_dithering",
    "Fill a rectangular, elliptical, or selected region with a pixel-art dither pattern between two colors (or stamp a single shadow/highlight color while keeping alternating pixels intact). Supports active selection clipping ('within_selection'), alpha preservation ('preserve_alpha': only dithers existing opaque pixels), string layer handles, and multi-frame targeting.",
    {
      x: coerceInt().optional().describe("Top-left X coordinate (defaults to selection bounds or 0)"),
      y: coerceInt().optional().describe("Top-left Y coordinate (defaults to selection bounds or 0)"),
      width: coerceInt(1).optional().describe("Width of dither region (defaults to selection width or canvas width)"),
      height: coerceInt(1).optional().describe("Height of dither region (defaults to selection height or canvas height)"),
      color1: z
        .string()
        .optional()
        .describe("First hex color, or 'keep'/omitted to leave alternating pixels untouched (ideal for non-destructive shading)"),
      color2: z
        .string()
        .optional()
        .describe("Second hex color (or 'keep'/omitted to only draw color1 pixels)"),
      pattern: z
        .enum(["checker_50", "light_25", "dense_75", "bayer_25", "bayer_50", "bayer_75", "horizontal", "vertical", "diagonal"])
        .default("checker_50")
        .describe("Dither pattern density/style"),
      shape: z
        .enum(["rect", "ellipse"])
        .default("rect")
        .describe("Region mask shape: 'rect' (axis-aligned rectangle) or 'ellipse' (inscribed nub-free ellipse for curved shading / radial falloff)"),
      within_selection: coerceBool()
        .default(true)
        .describe("If true (default), clips dithering to the active Pixelorama selection when one exists"),
      preserve_alpha: coerceBool()
        .default(false)
        .describe("If true, only dithers pixels where the target cel is currently non-transparent (alpha > alpha_threshold)"),
      alpha_threshold: coerceFloat(0, 1)
        .default(0.01)
        .describe("Alpha threshold used when preserve_alpha=true (0.0..1.0, default: 0.01)"),
      blend: coerceBool()
        .default(false)
        .describe("If true, alpha-blends dither colors over existing pixels instead of overwriting"),
      layer: layerHandleSchema,
      frame: coerceInt().optional().describe("Optional single target frame index (defaults to active frame when no batch selector is given)"),
      ...frameRangeFields,
    },
    async ({
      x,
      y,
      width,
      height,
      color1,
      color2,
      pattern,
      shape,
      within_selection,
      preserve_alpha,
      alpha_threshold,
      blend,
      layer,
      frame,
      frames,
      from_frame,
      to_frame,
      tag,
      all_frames,
    }) => {
      const payload: Record<string, unknown> = {
        pattern,
        shape,
        within_selection,
        preserve_alpha,
        alpha_threshold,
        blend,
      };
      if (x !== undefined) payload.x = x;
      if (y !== undefined) payload.y = y;
      if (width !== undefined) payload.width = width;
      if (height !== undefined) payload.height = height;
      if (color1 !== undefined) payload.color1 = color1;
      if (color2 !== undefined) payload.color2 = color2;
      if (layer !== undefined) payload.layer = layer;
      if (frame !== undefined) payload.frame = frame;
      if (frames !== undefined) payload.frames = frames;
      if (from_frame !== undefined) payload.from_frame = from_frame;
      if (to_frame !== undefined) payload.to_frame = to_frame;
      if (tag !== undefined) payload.tag = tag;
      if (all_frames !== undefined) payload.all_frames = all_frames;

      const result = await sendCommand("apply_dithering", payload);
      if (result.success && result.data) {
        const d = result.data;
        const count = d.frames_processed ?? 1;
        const frameLabel =
          count > 1
            ? `frames:[${(d.frames as number[]).join(",")}]`
            : `frame:${d.frame}`;
        const masks: string[] = [];
        if (d.shape === "ellipse") masks.push("ellipse");
        if (d.within_selection) masks.push("selection-clipped");
        if (d.preserve_alpha) masks.push("preserve-alpha");
        const maskStr = masks.length > 0 ? ` [${masks.join(", ")}]` : "";
        return {
          content: [
            {
              type: "text" as const,
              text: `✅ Dither applied at (${d.x},${d.y}) size ${d.width}×${d.height} (${d.pattern}${maskStr}, ${d.pixels_drawn} px) on [${frameLabel}, layer:${d.layer}]`,
            },
          ],
        };
      }
      return { content: [{ type: "text" as const, text: `❌ ${result.error}` }] };
    }
  );

  server.tool(
    "apply_drop_shadow",
    "Generate a cast drop shadow from the sprite's silhouette with customizable offsets, color, opacity, or create it as a separate layer.",
    {
      offset_x: coerceInt().default(1).describe("Horizontal shadow offset in pixels"),
      offset_y: coerceInt().default(1).describe("Vertical shadow offset in pixels"),
      color: z.string().default("#000000").describe("Shadow hex color"),
      opacity: coerceFloat(0, 1).default(0.5).describe("Shadow opacity as float (0.0 to 1.0)"),
      as_new_layer: coerceBool().default(false).describe("If true, generates the shadow onto a dedicated layer beneath the sprite"),
      layer: layerHandleSchema,
      frame: coerceInt().optional().describe("Optional target frame index (defaults to active frame)"),
      ...frameRangeFields,
    },
    async ({ offset_x, offset_y, color, opacity, as_new_layer, layer, frame, frames, from_frame, to_frame, tag, all_frames }) => {
      const params: Record<string, unknown> = { offset_x, offset_y, color, opacity, as_new_layer };
      if (layer !== undefined) params.layer = layer;
      if (frame !== undefined) params.frame = frame;
      if (frames !== undefined) params.frames = frames;
      if (from_frame !== undefined) params.from_frame = from_frame;
      if (to_frame !== undefined) params.to_frame = to_frame;
      if (tag !== undefined) params.tag = tag;
      if (all_frames !== undefined) params.all_frames = all_frames;
      const result = await sendCommand("apply_drop_shadow", params);
      return {
        content: [
          {
            type: "text" as const,
            text: result.success
              ? `✅ Drop Shadow applied: ${result.data?.shadow_pixels} pixels across ${result.data?.frames_processed ?? 1} frame(s) (offset: [${offset_x}, ${offset_y}], opacity: ${opacity}, new layer: ${as_new_layer}) on layer ${result.data?.layer}`
              : `❌ ${result.error}`,
          },
        ],
      };
    }
  );

  server.tool(
    "apply_glow",
    "Generate a glowing bloom / halo around non-transparent pixels (ideal for lanterns, neon lights, magic, or celestial shrines). Additively blends over existing pixels so glowing cores remain bright. TIP: To prevent creating oversized blobs around the entire layer, use 'source_color', 'luminance_threshold', or 'rect' to target only the emitting light sources (e.g. lantern flame or magic crystal). When 'as_new_layer: true', inserts a dedicated glow layer directly above the source layer with ADD blend mode.",
    {
      radius: coerceInt(1, 16).default(2).describe("Glow halo radius in pixels (1..16)"),
      color: z.string().default("#3498db").describe("Glow hex color (e.g. #ffb703)"),
      intensity: coerceFloat(0, 1).default(0.6).describe("Glow intensity as float (0.0 to 1.0)"),
      source_color: z
        .string()
        .optional()
        .describe("Optional hex color (e.g. '#ffb703'). If set, only pixels matching this color will emit glow, leaving all other artwork untouched."),
      tolerance: coerceFloat(0, 1)
        .default(0.15)
        .describe("Color matching tolerance when source_color is provided (0.0=exact, 1.0=match all)"),
      luminance_threshold: coerceFloat(0, 1)
        .optional()
        .describe("Optional minimum brightness threshold (0.0..1.0). If set, only pixels brighter than this threshold emit glow (ideal for lights/lanterns without glowing dark outlines/bark)."),
      falloff: z
        .enum(["smooth", "linear", "dither"])
        .default("smooth")
        .describe("Falloff curve: 'smooth' (quadratic falloff preventing solid blocky halos), 'linear', or 'dither' (Bayer matrix dithered pixel-art light)."),
      rect: safeJsonArray(coerceInt(0), 4)
        .refine((arr) => arr.length === 4, { message: "rect must have exactly 4 integers: [x, y, width, height]" })
        .optional()
        .describe("Optional [x, y, width, height] bounding box to restrict glow emission to a specific rectangular region."),
      as_new_layer: coerceBool()
        .default(false)
        .describe("If true, places the glow on a dedicated layer inserted directly above the target layer with ADD blend mode"),
      layer: layerHandleSchema,
      frame: coerceInt().optional().describe("Optional target frame index (defaults to active frame)"),
      ...frameRangeFields,
    },
    async ({ radius, color, intensity, source_color, tolerance, luminance_threshold, falloff, rect, as_new_layer, layer, frame, frames, from_frame, to_frame, tag, all_frames }) => {
      const params: Record<string, unknown> = { radius, color, intensity, tolerance, falloff, as_new_layer };
      if (source_color !== undefined) params.source_color = source_color;
      if (luminance_threshold !== undefined) params.luminance_threshold = luminance_threshold;
      if (rect !== undefined) params.rect = rect;
      if (layer !== undefined) params.layer = layer;
      if (frame !== undefined) params.frame = frame;
      if (frames !== undefined) params.frames = frames;
      if (from_frame !== undefined) params.from_frame = from_frame;
      if (to_frame !== undefined) params.to_frame = to_frame;
      if (tag !== undefined) params.tag = tag;
      if (all_frames !== undefined) params.all_frames = all_frames;

      const result = await sendCommand("apply_glow", params);
      const emitters = result.data?.emitters_found !== undefined ? ` (${result.data.emitters_found} emitters found)` : "";
      const glowPxVal = result.data?.glow_pixels ?? result.data?.candidate_pixels;
      const glowPixels = glowPxVal !== undefined ? ` [${glowPxVal} glow pixels]` : "";
      return {
        content: [
          {
            type: "text" as const,
            text: result.success
              ? `✅ Glow effect applied across ${result.data?.frames_processed ?? 1} frame(s) with radius ${radius}px, color ${color}, intensity ${intensity}, falloff: ${falloff}${emitters}${glowPixels} (new layer: ${as_new_layer}) on [frame:${result.data?.frame}, layer:${result.data?.layer}]`
              : `❌ ${result.error}`,
          },
        ],
      };
    }
  );

  server.tool(
    "apply_gradient",
    "Fill a region with a smooth linear, radial, or elliptical color gradient, with optional ordered dithering (Bayer 4x4 matrix), customizable falloff curves (smoothstep, inverse_square, exponential), feathering, and alpha-blending. Automatically clips to active selection if one exists.",
    {
      x1: coerceInt(0).default(0).describe("Top-left X of gradient area"),
      y1: coerceInt(0).default(0).describe("Top-left Y of gradient area"),
      x2: coerceInt(0).default(64).describe("Bottom-right X of gradient area"),
      y2: coerceInt(0).default(64).describe("Bottom-right Y of gradient area"),
      color1: z.string().default("#ffffff").describe("Start hex color"),
      color2: z.string().default("#000000").describe("End hex color"),
      blend: coerceBool().default(true).describe("If true, alpha-blends over underlying pixels instead of overwriting them"),
      dither: coerceBool().optional().describe("Enable Bayer ordered dithering (default: true for opaque gradients, auto-disabled for transparent/alpha endpoints)"),
      type: z.enum(["linear", "radial", "elliptical", "circle", "ellipse", "horizontal", "vertical"]).default("linear").describe("Gradient type / shape: 'linear', 'radial' (circular), or 'elliptical'"),
      shape: z.enum(["linear", "radial", "elliptical", "circle", "ellipse", "horizontal", "vertical"]).optional().describe("Alternative alias for type"),
      direction: z.enum(["vertical", "horizontal", "auto"]).default("auto").describe("Gradient direction for linear gradients: 'auto' (default, infers horizontal if width > height, else vertical), 'horizontal', or 'vertical'"),
      falloff: z.enum(["linear", "smoothstep", "smooth", "inverse_square", "exponential", "exp", "feather"]).default("linear").describe("Falloff curve: 'linear', 'smoothstep', 'inverse_square', or 'exponential'"),
      feather: coerceFloat(0.0, 1.0).default(0.0).describe("Feather edge softening amount (0.0 to 1.0)"),
      alpha: coerceFloat(0.0, 1.0).default(1.0).describe("Optional overall opacity multiplier (0.0 to 1.0, default: 1.0)"),
      layer: layerHandleSchema,
      frame: coerceInt().optional().describe("Optional target frame index (defaults to active frame)"),
    },
    async ({ x1, y1, x2, y2, color1, color2, blend, dither, type, shape, direction, falloff, feather, alpha, layer, frame }) => {
      const gradType = shape || type;
      const payload: Record<string, unknown> = {
        x1,
        y1,
        x2,
        y2,
        color1,
        color2,
        blend,
        type: gradType,
        shape: gradType,
        direction,
        falloff,
        feather,
        alpha,
        layer,
        frame,
      };
      if (dither !== undefined) {
        payload.dither = dither;
      }
      const result = await sendCommand("apply_gradient", payload);
      const ditherDesc = result.data?.dither ? "Bayer dithering" : "smooth blend";
      const resolvedDir = result.data?.direction || "linear";
      const inferredDir = result.data?.inferred_direction || resolvedDir;
      return {
        content: [
          {
            type: "text" as const,
            text: result.success
              ? `✅ ${gradType.toUpperCase()} Gradient [direction: "${resolvedDir}", inferred_direction: "${inferredDir}", dither: ${Boolean(result.data?.dither)}] (${resolvedDir} direction, ${falloff} falloff) applied with ${ditherDesc} from ${color1} to ${color2} (blend: ${blend}) on [frame:${result.data?.frame}, layer:${result.data?.layer}]${result.data?.selection_clipped ? " (clipped to selection)" : ""}`
              : `❌ ${result.error}`,
          },
        ],
      };
    }
  );

  server.tool(
    "check_seamless_tile",
    "Validate and optionally fix seamless wrap continuity along X, Y, or both axes using OKLab perceptual wrap-discontinuity checking (without forcing ugly 2px double stripes). Palette-locked fix_seams never interpolates off-palette RGB colors.",
    {
      tile_width: coerceInt(1).optional().describe("Tile width in pixels for multi-tile tilesets (defaults to full canvas width)"),
      tile_height: coerceInt(1).optional().describe("Tile height in pixels for multi-tile tilesets (defaults to full canvas height)"),
      axis: z
        .enum(["both", "x", "y"])
        .default("both")
        .describe("Wrapping axis to validate/fix: 'both' (default), 'x' (horizontal parallax/sidescroller), or 'y' (vertical)"),
      strict_match: coerceBool()
        .default(false)
        .describe("If false (default), uses OKLab wrap-boundary continuity vs local interior gradient; if true, requires exact opposite-edge pixel equality"),
      continuity_threshold: coerceFloat(0.01, 1.0)
        .default(0.08)
        .describe("Base OKLab ΔE threshold for wrap continuity when strict_match=false (default: 0.08)"),
      fix_seams: coerceBool().default(false).describe("If true, repairs seam discontinuities using strictly existing edge palette colors (0 new RGB colors introduced)"),
      dry_run: coerceBool().default(false).describe("If true with fix_seams, simulates seam correction without modifying canvas pixels"),
      layer: layerHandleSchema,
      frame: coerceInt().optional().describe("Optional target frame index (defaults to active frame)"),
    },
    async ({ tile_width, tile_height, axis, strict_match, continuity_threshold, fix_seams, dry_run, layer, frame }) => {
      const params: Record<string, unknown> = { axis, strict_match, continuity_threshold, fix_seams, dry_run };
      if (tile_width !== undefined) params.tile_width = tile_width;
      if (tile_height !== undefined) params.tile_height = tile_height;
      if (layer !== undefined) params.layer = layer;
      if (frame !== undefined) params.frame = frame;
      const result = await sendCommand("check_seamless_tile", params);
      if (result.success && result.data) {
        const d = result.data;
        let text = d.is_seamless
          ? `✅ All ${d.tiles_checked ?? 1} tile(s) (${d.tile_width}×${d.tile_height}, axis=${d.axis}) are 100% SEAMLESS! (mean wrap ΔE: x=${d.mean_x_seam_delta_e}, y=${d.mean_y_seam_delta_e})`
          : `⚠️ Seamless tile discontinuities across ${d.tiles_checked ?? 1} tile(s) (axis=${d.axis}): ${d.horizontal_seam_errors} horizontal, ${d.vertical_seam_errors} vertical (mean wrap ΔE: x=${d.mean_x_seam_delta_e}, y=${d.mean_y_seam_delta_e}).`;
        if (d.seams_fixed) {
          text += `\n🔧 Fixed ${d.fixed_pixels ?? 0} edge pixel(s) with 100% palette preservation (zero interpolated colors).`;
        } else if (fix_seams && dry_run) {
          text += `\n🔎 Dry-run mode: no pixels modified. Run with dry_run: false to commit fixes.`;
        } else if (!d.is_seamless) {
          text += `\n💡 Pass fix_seams: true to auto-correct.`;
        }
        return { content: [{ type: "text" as const, text }] };
      }
      return { content: [{ type: "text" as const, text: `❌ ${result.error}` }] };
    }
  );

  server.tool(
    "draw_text",
    "Render crisp pixel typography / full printable ASCII (32–126) bitmap font directly onto the canvas — supports uppercase (A–Z), true lowercase (a–z with descenders), digits (0–9), and all standard ASCII punctuation/symbols, plus optional drop shadow, outline, custom letter spacing, and fixed cell width for bitmap font atlases. Uses a stepped scaling ladder (Tier 1: 4-10 -> 1x/5px, Tier 2: 11-18 -> 2x/10px, Tier 3: 19-26 -> 3x/15px, Tier 4: 27-34 -> 4x/20px) or explicit 'scale' (1..8).",
    {
      text: z.string().describe("Text string to draw (full ASCII 32–126 + newline '\\n')"),
      x: coerceInt().default(0).describe("Starting top-left X position in pixels"),
      y: coerceInt().default(0).describe("Starting top-left Y position in pixels"),
      color: z.string().default("#ffffff").describe("Font hex color (e.g. '#ffffff' or '#e3d0a6')"),
      font_size: coerceInt(4, 64)
        .default(8)
        .describe("Font size ladder (pixels): 4-10 (1x / 5px glyphs), 11-18 (2x / 10px glyphs), 19-26 (3x / 15px glyphs), 27-34 (4x / 20px glyphs), >34 (round(fs/7)). For direct control, pass 'scale' (1..8)"),
      scale: coerceInt(1, 8)
        .optional()
        .describe("Explicit integer pixel scaling factor (1 to 8: 1=5px glyphs, 2=10px glyphs, 3=15px glyphs, etc.). Takes precedence over font_size"),
      shadow_color: z
        .string()
        .optional()
        .describe("Optional drop-shadow hex color drawn behind text (e.g. '#1a1020' or '#000000aa')"),
      shadow_offset_x: coerceInt(-16, 16)
        .optional()
        .describe("Horizontal shadow offset in pixels (defaults to effective scale)"),
      shadow_offset_y: coerceInt(-16, 16)
        .optional()
        .describe("Vertical shadow offset in pixels (defaults to effective scale)"),
      outline_color: z
        .string()
        .optional()
        .describe("Optional 1-texel outline hex color drawn around text glyphs (e.g. '#000000')"),
      outline_mode: z
        .enum(["full", "cardinal"])
        .default("full")
        .describe("Outline connectivity when outline_color is set: 'full' (8-way including corners) or 'cardinal' (4-way N/S/E/W)"),
      letter_spacing: coerceInt(0, 16)
        .default(1)
        .describe("Horizontal spacing between glyphs in unscaled font texels (default: 1)"),
      cell_width: coerceInt(1, 32)
        .optional()
        .describe("Optional fixed advance width per character in unscaled font texels (useful for fixed-grid bitmap font atlases)"),
      layer: layerHandleSchema,
      frame: coerceInt().optional().describe("Optional target frame index (defaults to active frame)"),
    },
    async ({
      text,
      x,
      y,
      color,
      font_size,
      scale,
      shadow_color,
      shadow_offset_x,
      shadow_offset_y,
      outline_color,
      outline_mode,
      letter_spacing,
      cell_width,
      layer,
      frame,
    }) => {
      const payload: Record<string, unknown> = {
        text,
        x,
        y,
        color,
        font_size,
        outline_mode,
        letter_spacing,
      };
      if (scale !== undefined) payload.scale = scale;
      if (shadow_color !== undefined) payload.shadow_color = shadow_color;
      if (shadow_offset_x !== undefined) payload.shadow_offset_x = shadow_offset_x;
      if (shadow_offset_y !== undefined) payload.shadow_offset_y = shadow_offset_y;
      if (outline_color !== undefined) payload.outline_color = outline_color;
      if (cell_width !== undefined) payload.cell_width = cell_width;
      if (layer !== undefined) payload.layer = layer;
      if (frame !== undefined) payload.frame = frame;
      const result = await sendCommand("draw_text", payload);
      const d = result.data;
      const bbox = d?.bounding_box;
      const metricsStr = d?.scale !== undefined
        ? ` (scale: ${d.scale}x, glyph_height: ${d.glyph_height ?? d.scale * 5}px, char_advance: ${d.char_advance ?? d.scale * 5}px)`
        : "";
      const fxTags: string[] = [];
      if (d?.has_outline) fxTags.push(`outline:${outline_color}`);
      if (d?.has_shadow) fxTags.push(`shadow:${shadow_color}`);
      const fxStr = fxTags.length > 0 ? ` [${fxTags.join(", ")}]` : "";
      const bboxStr = bbox ? ` [BoundingBox: ${bbox.width}×${bbox.height} at (${bbox.left},${bbox.top}) to (${bbox.right},${bbox.bottom}), advance: ${bbox.advance}px]` : "";
      return {
        content: [
          {
            type: "text" as const,
            text: result.success
              ? `✅ Rendered "${text}" (${d?.chars_drawn} characters)${metricsStr}${fxStr} at (${x}, ${y}) with color ${color} on [frame:${d?.frame}, layer:${d?.layer}]${bboxStr}`
              : `❌ ${result.error}`,
          },
        ],
      };
    }
  );

  // ── eval_gdscript ──────────────────────────────────────────────────────────
  server.tool(
    "eval_gdscript",
    "Execute custom GDScript code natively inside Pixelorama. The script runs with direct access to 'api' (ApiContext with get_pixel, get_layer_image, get_composite_image, get_layers, get_canvas_size, create_image, set_pixel_safe, has_layer, is_valid_image), 'image' (target Cel Image), 'project', and 'params'. HIGH PERFORMANCE BULK WRITES: To avoid slow per-pixel loops, 'run()' can return a PackedByteArray (raw RGBA8/RGB8 bytes) or Image (Image.create(w, h, false, Image.FORMAT_RGBA8) or api.create_image(w, h)) for instant blit commit in < 0.1ms; canvas automatically adapts if dimensions differ. Custom values: 'run()' can also return arbitrary JSON-serializable values (String, Array, Dictionary, int, float, bool) which are returned in 'Value:'. Out-of-bounds 'set_pixel', 'get_pixel', and null 'get_width()'/'get_height()' calls are transparently bounds-checked to guarantee zero crash. 'api.get_layer_image(name)' safely returns an empty transparent canvas-sized Image if the layer does not exist, preventing null pointer segfaults.",
    {
      code: z
        .string()
        .describe("GDScript code. Can define 'func run(api, image: Image, project, params: Dictionary):' (can return Image, PackedByteArray, or custom value) or provide bare script statements that mutate 'image'."),
      layer: layerHandleSchema,
      frame: coerceInt(0).optional().describe("Optional target frame index (defaults to active frame when no multi-frame selector is given)"),
      ...frameRangeFields,
      params: z
        .record(z.any())
        .optional()
        .describe("Optional key-value parameters dictionary passed into script (in multi-frame mode, 'frame_index', 'frame_t' [0..1], and 'frame_count' are automatically injected per frame)"),
      record_undo: coerceBool()
        .optional()
        .describe("If true (default), records this change in Pixelorama's Undo/Redo history. Set to false during heavy multi-layer bulk procedural generation passes to drastically conserve editor memory."),
    },
    async ({ code, layer, frame, frames, from_frame, to_frame, tag, all_frames, params, record_undo }) => {
      const payload: Record<string, unknown> = { code, params: params ?? {}, record_undo: record_undo ?? true };
      if (layer !== undefined) payload.layer = layer;
      if (frame !== undefined) payload.frame = frame;
      if (frames !== undefined) payload.frames = frames;
      if (from_frame !== undefined) payload.from_frame = from_frame;
      if (to_frame !== undefined) payload.to_frame = to_frame;
      if (tag !== undefined) payload.tag = tag;
      if (all_frames !== undefined) payload.all_frames = all_frames;
      const result = await sendCommand("eval_gdscript", payload, 120_000);
      if (result.success && result.data?.multi_frame) {
        const d = result.data;
        const clipNote = Number(d.clipped_pixels) > 0 ? ` (⚠️ ${d.clipped_pixels} clipped px)` : "";
        return {
          content: [
            {
              type: "text" as const,
              text: `⚡ GDScript compiled once & executed across ${d.frames_processed} frame(s) [${(d.frames as number[]).join(",")}] on layer ${d.layer}${clipNote}`,
            },
          ],
        };
      }
      const resVal = result.data?.result;
      const val = result.data?.value;
      const resStr = resVal !== undefined ? JSON.stringify(resVal) : "completed";
      const valStr = val !== null && val !== undefined ? `\nValue: ${typeof val === "object" ? JSON.stringify(val, null, 2) : String(val)}` : "";
      const warnStr = result.data?.warning ? `\n${result.data.warning}` : "";
      return {
        content: [
          {
            type: "text" as const,
            text: result.success
              ? `⚡ GDScript executed successfully on [frame:${result.data?.frame}, layer:${result.data?.layer}]: ${resStr}${valStr}${warnStr}`
              : `❌ ${result.error}`,
          },
        ],
      };
    }
  );
}
