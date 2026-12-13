/**
 * Vision & Pixel-Art Craft QA Tools — Multimodal Visual Inspection & Forensics
 *
 * Allows multimodal LLMs to visually inspect the Pixelorama canvas in diagnostic
 * modes (silhouette, value check, tile preview, onion skin, frame diff, defect
 * overlay, pixel grid & coordinate rulers, dual 1x+zoom), inspect full animation
 * contact sheets, and run quantitative pixel-art craft audits.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { sendCommand } from "../bridge/pixelorama_client.js";
import {
  coerceInt,
  coerceFloat,
  coerceBool,
  safeJsonArray,
  layerHandleSchema,
  frameRangeFields,
} from "../utils/schema_helpers.js";

export function registerVisionTools(server: McpServer): void {
  // ── capture_canvas_image ─────────────────────────────────────────────────
  server.tool(
    "capture_canvas_image",
    "Capture a visual PNG screenshot of the canvas (all visible layers with full WYSIWYG blend modes/clipping masks, or a single isolated layer). Supports diagnostic inspection modes ('normal', 'silhouette', 'value_check', 'tile_preview', 'onion_skin', 'diff', 'defect_overlay'), custom backdrops ('transparent', 'checker', 'dark', 'light', '#hex'), crisp pixel grid + coordinate rulers, dual 1x + zoomed readability layout, sub-region cropping, and nearest-neighbor scaling.",
    {
      frame: coerceInt(0)
        .optional()
        .describe("Frame index to capture (defaults to current active frame)"),
      layer: layerHandleSchema
        .optional()
        .describe("Optional single layer index, ID, or name to isolate instead of compositing all visible layers"),
      mode: z
        .enum(["normal", "silhouette", "value_check", "tile_preview", "onion_skin", "diff", "defect_overlay"])
        .optional()
        .describe("Diagnostic render mode (default: 'normal'). Use 'silhouette' to test readability, 'value_check' for grayscale contrast, 'tile_preview' for NxM seamless tiling, 'onion_skin' for motion arcs, 'diff' for frame delta, 'defect_overlay' to highlight orphans/jaggies/banding."),
      background: z
        .string()
        .optional()
        .describe("Backdrop behind transparent pixels: 'transparent' (default), 'checker', 'dark', 'light', or a '#rrggbb' hex color"),
      x: coerceInt(0).optional().describe("Optional crop region top-left X coordinate"),
      y: coerceInt(0).optional().describe("Optional crop region top-left Y coordinate"),
      width: coerceInt(1).optional().describe("Optional crop region width in pixels"),
      height: coerceInt(1).optional().describe("Optional crop region height in pixels"),
      max_size: coerceInt(1, 4096)
        .optional()
        .describe("Optional maximum image dimension in pixels (downscales to fit while preserving aspect ratio)"),
      scale: coerceFloat(0.01, 32.0)
        .optional()
        .describe("Scale factor (0.01..32.0). Values > 1.0 (e.g. 4, 8) magnify pixels using nearest-neighbor interpolation"),
      show_grid: coerceBool()
        .optional()
        .describe("Overlay crisp 1px pixel grid + major gridlines (best with scale >= 4)"),
      grid_step: coerceInt(1, 64)
        .optional()
        .describe("Major gridline & coordinate ruler tick interval in canvas pixels (default: 8)"),
      show_rulers: coerceBool()
        .optional()
        .describe("Draw crisp top & left coordinate ruler strips so you can read exact (x, y) pixel coordinates visually"),
      dual_scale: coerceBool()
        .optional()
        .describe("Render a 1x native-size readability panel side-by-side next to the zoomed inspection view"),
      tile_repeat_x: coerceInt(1, 6)
        .optional()
        .describe("Horizontal repeat count for mode='tile_preview' (default: 3)"),
      tile_repeat_y: coerceInt(1, 6)
        .optional()
        .describe("Vertical repeat count for mode='tile_preview' (default: 3)"),
      onion_past: coerceInt(0, 5)
        .optional()
        .describe("Number of past frames tinted blue in mode='onion_skin' (default: 1)"),
      onion_future: coerceInt(0, 5)
        .optional()
        .describe("Number of future frames tinted red in mode='onion_skin' (default: 1)"),
      compare_frame: coerceInt(0)
        .optional()
        .describe("Reference frame index for mode='diff' (default: frame - 1)"),
    },
    async ({
      frame,
      layer,
      mode,
      background,
      x,
      y,
      width,
      height,
      max_size,
      scale,
      show_grid,
      grid_step,
      show_rulers,
      dual_scale,
      tile_repeat_x,
      tile_repeat_y,
      onion_past,
      onion_future,
      compare_frame,
    }) => {
      const params: Record<string, unknown> = {};
      if (frame !== undefined) params.frame = frame;
      if (layer !== undefined) params.layer = layer;
      if (mode !== undefined) params.mode = mode;
      if (background !== undefined) params.background = background;
      if (x !== undefined) params.x = x;
      if (y !== undefined) params.y = y;
      if (width !== undefined) params.width = width;
      if (height !== undefined) params.height = height;
      if (max_size !== undefined) params.max_size = max_size;
      if (scale !== undefined) params.scale = scale;
      if (show_grid !== undefined) params.show_grid = show_grid;
      if (grid_step !== undefined) params.grid_step = grid_step;
      if (show_rulers !== undefined) params.show_rulers = show_rulers;
      if (dual_scale !== undefined) params.dual_scale = dual_scale;
      if (tile_repeat_x !== undefined) params.tile_repeat_x = tile_repeat_x;
      if (tile_repeat_y !== undefined) params.tile_repeat_y = tile_repeat_y;
      if (onion_past !== undefined) params.onion_past = onion_past;
      if (onion_future !== undefined) params.onion_future = onion_future;
      if (compare_frame !== undefined) params.compare_frame = compare_frame;

      const result = await sendCommand("get_canvas_image_base64", params);

      if (result.success && result.data && typeof result.data.base64 === "string") {
        const d = result.data;
        const byteSize = Math.round(((d.base64 as string).length * 3) / 4);
        const regionInfo = d.region
          ? ` region (${d.region.x},${d.region.y} ${d.region.width}x${d.region.height})`
          : "";
        const downscaleInfo = d.downscaled ? ` [downscaled to ${d.width}×${d.height}]` : "";
        const scaleVal = d.effective_scale ?? d.scale ?? scale ?? 1;
        const modeInfo = d.mode && d.mode !== "normal" ? `, mode: ${d.mode}` : "";
        const layerInfo = typeof d.layer === "number" && d.layer >= 0 ? `, layer: ${d.layer}` : "";
        const diffInfo =
          d.changed_pixels !== undefined
            ? `, changed: ${d.changed_pixels} px vs frame ${d.compare_frame}`
            : "";
        return {
          content: [
            {
              type: "image" as const,
              data: d.base64 as string,
              mimeType: "image/png",
            },
            {
              type: "text" as const,
              text: `🖼️ Canvas snapshot captured (${d.width}×${d.height} px, scale: ${scaleVal}x${modeInfo}${layerInfo}${regionInfo}${downscaleInfo}${diffInfo}, frame ${d.frame}, ~${Math.round(byteSize / 1024)} KB PNG).`,
            },
          ],
        };
      }

      return {
        content: [
          {
            type: "text" as const,
            text: `❌ Failed to capture canvas image: ${result.error ?? "Unknown error"}`,
          },
        ],
      };
    }
  );

  // ── capture_contact_sheet ────────────────────────────────────────────────
  server.tool(
    "capture_contact_sheet",
    "Pack multiple animation frames (all frames, a specific animation tag, or a frame range) into ONE labeled PNG contact sheet grid showing frame numbers (F0, F1...), durations, backdrop, and a baseline alignment guide. Inspect an entire walk/attack cycle in a single vision call.",
    {
      ...frameRangeFields,
      layer: layerHandleSchema
        .optional()
        .describe("Optional single layer to isolate across all frames"),
      columns: coerceInt(1, 32)
        .optional()
        .describe("Grid columns (auto-calculated if omitted)"),
      scale: coerceInt(1, 16)
        .optional()
        .describe("Integer nearest-neighbor scale factor per frame (auto-calculated if omitted)"),
      padding: coerceInt(2, 32)
        .optional()
        .describe("Padding in pixels between cells (default: 8)"),
      background: z
        .string()
        .optional()
        .describe("Cell backdrop: 'checker' (default), 'dark', 'light', 'transparent', or '#rrggbb'"),
      show_baseline: coerceBool()
        .optional()
        .describe("Draw a horizontal dashed baseline guide across cells to spot foot/anchor jitter (default: true)"),
    },
    async ({
      frames,
      from_frame,
      to_frame,
      tag,
      all_frames,
      layer,
      columns,
      scale,
      padding,
      background,
      show_baseline,
    }) => {
      const params: Record<string, unknown> = {};
      if (frames !== undefined) params.frames = frames;
      if (from_frame !== undefined) params.from_frame = from_frame;
      if (to_frame !== undefined) params.to_frame = to_frame;
      if (tag !== undefined) params.tag = tag;
      if (all_frames !== undefined) params.all_frames = all_frames;
      if (layer !== undefined) params.layer = layer;
      if (columns !== undefined) params.columns = columns;
      if (scale !== undefined) params.scale = scale;
      if (padding !== undefined) params.padding = padding;
      if (background !== undefined) params.background = background;
      if (show_baseline !== undefined) params.show_baseline = show_baseline;

      const result = await sendCommand("capture_contact_sheet", params);
      if (result.success && result.data && typeof result.data.base64 === "string") {
        const d = result.data;
        const tagLabel = d.tag ? ` tag="${d.tag}"` : "";
        const byteSize = Math.round(((d.base64 as string).length * 3) / 4);
        return {
          content: [
            {
              type: "image" as const,
              data: d.base64 as string,
              mimeType: "image/png",
            },
            {
              type: "text" as const,
              text: `🎞️ Contact sheet captured: ${d.frame_count} frame(s)${tagLabel} [${(d.frames as number[]).join(", ")}] at ${d.fps} FPS (${d.width}×${d.height} px, ~${Math.round(byteSize / 1024)} KB PNG).`,
            },
          ],
        };
      }
      return {
        content: [
          {
            type: "text" as const,
            text: `❌ Failed to capture contact sheet: ${result.error ?? "Unknown error"}`,
          },
        ],
      };
    }
  );

  // ── audit_pixel_art ──────────────────────────────────────────────────────
  server.tool(
    "audit_pixel_art",
    "Run a comprehensive AAA pixel-art craft audit on one frame, a frame range, or an animation tag. Detects interior color orphans (separating intentional dithering), 2x2 diagonal L-corner doubles, staircase contour jaggies, outline-hugging 1px banding, pillow-shading / light-direction alignment, OKLab ΔE near-duplicate color leaks, semi-transparency leaks, and multi-frame animation foot drift / mass flicker / duplicate frames / loop jump. Optionally returns a color-coded defect-overlay PNG.",
    {
      frame: coerceInt(0)
        .optional()
        .describe("Single frame index to audit (defaults to current frame unless range/tag/all_frames is set)"),
      ...frameRangeFields,
      layer: layerHandleSchema
        .optional()
        .describe("Optional single layer to audit (when omitted with all_layers=true, audits the WYSIWYG composite)"),
      all_layers: coerceBool()
        .default(true)
        .describe("Audit the full WYSIWYG composite across all visible layers (default: true)"),
      max_colors: coerceInt(0, 256)
        .optional()
        .describe("Optional color count budget (0 = no cap)"),
      max_orphan_pct: coerceFloat(0, 100)
        .default(5.0)
        .describe("Warning threshold for orphan pixel percentage (default: 5.0%)"),
      expected_light_dir: safeJsonArray(coerceFloat(-10, 10), 2)
        .optional()
        .describe("Expected 2D light direction vector [dx, dy] (default: [-0.7, -0.7] top-left)"),
      return_overlay_image: coerceBool()
        .default(false)
        .describe("When true, returns an annotated defect-overlay PNG (or multi-frame defect contact sheet for animations) alongside the scorecard (red=orphans/strays, magenta=jaggies/L-doubles, yellow=banding)"),
      is_loop: coerceBool()
        .default(true)
        .describe("Whether multi-frame animation is a seamless loop (default: true). Set false for one-shot animations like attack/death/jump to suppress loop_wrap_jump warnings."),
      overlay_scale: coerceInt(1, 16)
        .optional()
        .describe("Optional integer scale for defect overlay PNG (auto-scaled if omitted)"),
      background: z
        .string()
        .optional()
        .describe("Backdrop for defect overlay PNG (default: 'dark')"),
    },
    async ({
      frame,
      frames,
      from_frame,
      to_frame,
      tag,
      all_frames,
      layer,
      all_layers,
      max_colors,
      max_orphan_pct,
      expected_light_dir,
      return_overlay_image,
      is_loop,
      overlay_scale,
      background,
    }) => {
      const params: Record<string, unknown> = {
        all_layers,
        max_orphan_pct,
        return_overlay_image,
        is_loop,
      };
      if (frame !== undefined) params.frame = frame;
      if (frames !== undefined) params.frames = frames;
      if (from_frame !== undefined) params.from_frame = from_frame;
      if (to_frame !== undefined) params.to_frame = to_frame;
      if (tag !== undefined) params.tag = tag;
      if (all_frames !== undefined) params.all_frames = all_frames;
      if (layer !== undefined) params.layer = layer;
      if (max_colors !== undefined) params.max_colors = max_colors;
      if (expected_light_dir !== undefined) params.expected_light_dir = expected_light_dir;
      if (overlay_scale !== undefined) params.overlay_scale = overlay_scale;
      if (background !== undefined) params.background = background;

      const result = await sendCommand("audit_pixel_art", params);
      if (!result.success || !result.data) {
        return {
          content: [
            {
              type: "text" as const,
              text: `❌ Pixel-art audit failed: ${result.error ?? "Unknown error"}`,
            },
          ],
        };
      }

      const d = result.data;
      const pf = d.primary_frame as Record<string, Record<string, unknown>>;
      const orp = pf.orphans ?? {};
      const jag = pf.jaggies ?? {};
      const bnd = pf.banding ?? {};
      const shd = pf.shading ?? {};
      const pal = pf.palette ?? {};
      const sil = pf.silhouette ?? {};

      const badge = d.status === "PASS" ? "✅ PASS" : d.status === "WARN" ? "⚠️ WARN" : "❌ FAIL";
      const primaryNote = Number(d.frames_audited) > 1 ? ` — Worst Frame (Frame ${pf.frame})` : ` (Frame ${pf.frame})`;
      const lines: string[] = [
        `## 🎨 Pixel-Art Craft Audit — ${badge} (${d.total_issues} issue(s), ${d.frames_audited} frame(s))`,
        "",
        `### Primary Frame${primaryNote}`,
        `- **Cluster Economy**: ${orp.orphan_rate_pct}% orphan rate (${orp.floating_stray_pixels} floating strays, ${orp.interior_color_orphans} interior color orphans, ${orp.dither_checker_pixels} intentional dither px / ${orp.total_opaque_pixels} opaque px)`,
        `- **Contours & Jaggies**: ${jag.total_jaggies} total (${jag.l_double_count} 2×2 L-corner doubles, ${jag.staircase_jaggy_count} staircase inflections)`,
        `- **Banding**: ${bnd.banding_pixel_count} pixel(s) in parallel 1px outline-hugging bands`,
        `- **Lighting & Volume**: pillow_shading=${shd.pillow_shading_suspected ? "⚠️ SUSPECTED" : "✅ OK"} | light_alignment=${shd.light_alignment} (detected dir: [${Array.isArray(shd.detected_light_dir) ? (shd.detected_light_dir as number[]).join(", ") : "0, 0"}]) | center_vs_rim=${shd.center_vs_rim_luma_delta} | quadrant_spread=${shd.quadrant_luma_spread}`,
        `- **Silhouette Cohesion**: ${sil.component_count ?? 1} island(s) (${sil.detached_island_count ?? 0} small detached 2–8px debris fragment(s))`,
        `- **Palette Hygiene**: ${pal.unique_colors} unique colors${Number(pal.max_colors) > 0 ? ` / ${pal.max_colors} budget` : ""} | ${pal.near_duplicate_count} near-duplicate pair(s) | ${pal.value_mud_count ?? 0} low-contrast value-mud pair(s) | ${pal.rare_leak_count ?? 0} rare 1–2px leak color(s) | ${pal.semi_transparent_pixels} semi-transparent px | pure black ${pal.pure_black_pct}% / pure white ${pal.pure_white_pct}%`,
      ];

      const sampleCoords: string[] = [];
      if (Array.isArray(orp.stray_coords) && orp.stray_coords.length > 0) {
        sampleCoords.push(
          `  - Strays: ${(orp.stray_coords as number[][]).slice(0, 12).map((p) => `(${p[0]},${p[1]})`).join(", ")}`
        );
      }
      if (Array.isArray(orp.orphan_coords) && orp.orphan_coords.length > 0) {
        sampleCoords.push(
          `  - Interior Orphans: ${(orp.orphan_coords as number[][]).slice(0, 12).map((p) => `(${p[0]},${p[1]})`).join(", ")}`
        );
      }
      if (Array.isArray(jag.l_double_coords) && jag.l_double_coords.length > 0) {
        sampleCoords.push(
          `  - L-Doubles: ${(jag.l_double_coords as number[][]).slice(0, 12).map((p) => `(${p[0]},${p[1]})`).join(", ")}`
        );
      }
      if (Array.isArray(jag.staircase_coords) && jag.staircase_coords.length > 0) {
        sampleCoords.push(
          `  - Staircase Jaggies: ${(jag.staircase_coords as number[][]).slice(0, 12).map((p) => `(${p[0]},${p[1]})`).join(", ")}`
        );
      }
      if (Array.isArray(bnd.banding_coords) && bnd.banding_coords.length > 0) {
        sampleCoords.push(
          `  - Banding: ${(bnd.banding_coords as number[][]).slice(0, 12).map((p) => `(${p[0]},${p[1]})`).join(", ")}`
        );
      }
      if (Array.isArray(pal.near_duplicate_pairs) && pal.near_duplicate_pairs.length > 0) {
        const pairs = (pal.near_duplicate_pairs as Array<{ color_a: string; color_b: string; delta_e: number }>)
          .slice(0, 8)
          .map((p) => `${p.color_a}≈${p.color_b} (ΔE=${p.delta_e})`)
          .join(", ");
        sampleCoords.push(`  - Near-Duplicate Colors: ${pairs}`);
      }
      if (Array.isArray(pal.value_mud_pairs) && pal.value_mud_pairs.length > 0) {
        const muds = (pal.value_mud_pairs as Array<{ color_a: string; color_b: string; delta_l: number }>)
          .slice(0, 8)
          .map((p) => `${p.color_a}/${p.color_b} (|ΔL|=${p.delta_l})`)
          .join(", ");
        sampleCoords.push(`  - Value-Mud Pairs: ${muds}`);
      }
      if (Array.isArray(pal.rare_leak_colors) && pal.rare_leak_colors.length > 0) {
        const leaks = (pal.rare_leak_colors as Array<{ color: string; pixels: number; sample_coord: number[] }>)
          .slice(0, 8)
          .map((l) => `${l.color} (${l.pixels}px @ ${l.sample_coord[0]},${l.sample_coord[1]})`)
          .join(", ");
        sampleCoords.push(`  - Rare 1–2px Leak Colors: ${leaks}`);
      }

      if (sampleCoords.length > 0) {
        lines.push("", "### Pinpointed Coordinates", ...sampleCoords);
      }

      // Per-frame breakdown across ALL audited frames when multi-frame
      const perFrameList = Array.isArray(d.per_frame)
        ? (d.per_frame as Array<Record<string, unknown>>)
        : [];
      if (perFrameList.length > 1) {
        lines.push("", "### Per-Frame Summary");
        for (const fr of perFrameList) {
          const fOrp = (fr.orphans ?? {}) as Record<string, unknown>;
          const fJag = (fr.jaggies ?? {}) as Record<string, unknown>;
          const fBnd = (fr.banding ?? {}) as Record<string, unknown>;
          const fPal = (fr.palette ?? {}) as Record<string, unknown>;
          const fBadge = fr.status === "PASS" ? "✅" : fr.status === "WARN" ? "⚠️" : "❌";
          lines.push(
            `- **Frame ${fr.frame}**: ${fBadge} ${fr.status} (${fr.issue_count} issue(s)) | strays=${fOrp.floating_stray_pixels}, orphans=${fOrp.interior_color_orphans} (${fOrp.orphan_rate_pct}%), jaggies=${fJag.total_jaggies}, banding=${fBnd.banding_pixel_count}, colors=${fPal.unique_colors}`
          );
        }
      }

      const anim = d.animation as Record<string, unknown> | undefined;
      if (anim && anim.evaluated) {
        lines.push(
          "",
          `### Animation Continuity (${anim.frames_audited} frames${anim.is_loop === false ? ", one-shot" : ", loop"})`,
          `- **Baseline Y Drift**: ${anim.baseline_y_drift} px`,
          `- **Silhouette Mass Variance**: ${anim.area_variance_pct}%`,
          `- **Adjacent Duplicate Pairs**: ${Array.isArray(anim.duplicate_adjacent_frames) ? anim.duplicate_adjacent_frames.length : 0}`,
          `- **Loop Wrap Jump**: ${anim.loop_wrap_diff_pixels} px (${anim.loop_wrap_jump_ratio}x mean step delta ${anim.mean_step_diff_pixels} px)`
        );
      }

      const allIssues: Array<{ frame?: number; severity: string; category: string; message: string }> = [];
      if (perFrameList.length > 1) {
        for (const fr of perFrameList) {
          const fIssues = (fr.issues as Array<{ severity: string; category: string; message: string }>) ?? [];
          for (const iss of fIssues) {
            allIssues.push({ frame: Number(fr.frame), ...iss });
          }
        }
      } else {
        for (const iss of ((pf.issues as unknown as Array<{ severity: string; category: string; message: string }>) ?? [])) {
          allIssues.push(iss);
        }
      }
      for (const iss of ((anim?.issues as Array<{ severity: string; category: string; message: string }>) ?? [])) {
        allIssues.push(iss);
      }
      if (allIssues.length > 0) {
        lines.push("", "### Actionable Findings");
        for (const iss of allIssues) {
          const icon = iss.severity === "error" ? "❌" : "⚠️";
          const fTag = iss.frame !== undefined ? `[Frame ${iss.frame}] ` : "";
          lines.push(`- ${icon} ${fTag}[${iss.category}] ${iss.message}`);
        }
      }

      const content: Array<
        | { type: "image"; data: string; mimeType: string }
        | { type: "text"; text: string }
      > = [];

      if (typeof d.overlay_base64 === "string" && d.overlay_base64.length > 0) {
        content.push({
          type: "image" as const,
          data: d.overlay_base64,
          mimeType: "image/png",
        });
        lines.push(
          "",
          `_Defect Overlay (${d.overlay_width}×${d.overlay_height} px): Red = orphans/strays, Magenta = jaggies/L-doubles, Yellow = banding._`
        );
      }

      content.push({ type: "text" as const, text: lines.join("\n") });
      return { content };
    }
  );
}
