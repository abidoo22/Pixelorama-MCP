/**
 * Color & Palette Tools
 *
 * Tools for setting/querying colors, palette management, color replacement,
 * and HSV color adjustments.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { sendCommand } from "../bridge/pixelorama_client.js";
import { coerceInt, coerceFloat, coerceBool, safeJsonArray, layerHandleSchema, frameRangeFields } from "../utils/schema_helpers.js";

export function registerColorTools(server: McpServer): void {
  server.tool(
    "set_color",
    "Set the active drawing color (foreground or background). This affects all subsequent drawing operations.",
    {
      color: z
        .string()
        .describe("Color as hex string (e.g. '#FF5733', '#00FF00')"),
      button: coerceInt(0, 1)
        .default(0)
        .describe("0 for foreground (left mouse button), 1 for background (right mouse button)"),
    },
    async ({ color, button }) => {
      const hexRegex = /^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
      if (!hexRegex.test(color.trim())) {
        return {
          content: [
            {
              type: "text" as const,
              text: `❌ Invalid color hex format: "${color}". Expected valid hex color such as '#FF5733' or '#00FF00'`,
            },
          ],
        };
      }
      const result = await sendCommand("set_color", { color, button });
      return {
        content: [
          {
            type: "text" as const,
            text: result.success
              ? `✅ ${button === 0 ? "Foreground" : "Background"} color set to ${color}`
              : `❌ ${result.error}`,
          },
        ],
      };
    }
  );

  server.tool(
    "get_color",
    "Get the current foreground and background drawing colors.",
    {},
    async () => {
      const result = await sendCommand("get_color", {});
      if (result.success && result.data) {
        return {
          content: [
            {
              type: "text" as const,
              text: `Colors:\n- Foreground: ${result.data.foreground}\n- Background: ${result.data.background}`,
            },
          ],
        };
      }
      return {
        content: [
          { type: "text" as const, text: `❌ ${result.error}` },
        ],
      };
    }
  );

  server.tool(
    "color_replace",
    "Replace all pixels of old_color with new_color on one or multiple animation frames (supports frames, from_frame/to_frame, tag, all_frames). Invaluable for palette swapping, elemental variants, and skin tone adjustments.",
    {
      old_color: z.string().describe("Hex color to be replaced (e.g. '#e74c3c')"),
      new_color: z.string().describe("New hex color to replace with (e.g. '#3498db' or '#00000000' for transparency)"),
      tolerance: coerceFloat(0, 1)
        .default(0.05)
        .describe("Color distance tolerance (0.0 = exact match, 0.1 = includes near shades)"),
      preserve_alpha: coerceBool()
        .default(false)
        .describe("If true, retains each target pixel's existing alpha channel instead of replacing with new_color's alpha (defaults to false)"),
      layer: layerHandleSchema,
      frame: coerceInt(0).optional().describe("Optional target frame index (defaults to active frame)"),
      ...frameRangeFields,
    },
    async ({ old_color, new_color, tolerance, preserve_alpha, layer, frame, frames, from_frame, to_frame, tag, all_frames }) => {
      const params: Record<string, unknown> = { old_color, new_color, tolerance, preserve_alpha };
      if (layer !== undefined) params.layer = layer;
      if (frame !== undefined) params.frame = frame;
      if (frames !== undefined) params.frames = frames;
      if (from_frame !== undefined) params.from_frame = from_frame;
      if (to_frame !== undefined) params.to_frame = to_frame;
      if (tag !== undefined) params.tag = tag;
      if (all_frames !== undefined) params.all_frames = all_frames;
      const result = await sendCommand("color_replace", params);
      if (result.success && result.data) {
        const fp = result.data.frames_processed ?? 1;
        return {
          content: [
            {
              type: "text" as const,
              text: `✅ Replaced ${result.data.replaced_pixels} pixels from ${old_color} to ${new_color} across ${fp} frame(s) on layer ${result.data.layer}`,
            },
          ],
        };
      }
      return { content: [{ type: "text" as const, text: `❌ ${result.error}` }] };
    }
  );

  server.tool(
    "adjust_hsv",
    "Adjust Hue, Saturation, and Brightness/Value on one or multiple animation frames (supports frames, from_frame/to_frame, tag, all_frames).",
    {
      hue_shift: coerceFloat(-180, 180)
        .default(0)
        .describe("Hue shift in degrees (-180 to +180)"),
      saturation: coerceFloat(0, 5)
        .default(1.0)
        .describe("Saturation multiplier (0 = grayscale, 1.0 = original, 2.0 = highly vibrant)"),
      value: coerceFloat(0, 5)
        .default(1.0)
        .describe("Value/Brightness multiplier (0 = black, 1.0 = original, 1.5 = brighter)"),
      layer: layerHandleSchema,
      frame: coerceInt(0).optional().describe("Optional target frame index (defaults to active frame)"),
      ...frameRangeFields,
    },
    async ({ hue_shift, saturation, value, layer, frame, frames, from_frame, to_frame, tag, all_frames }) => {
      const params: Record<string, unknown> = { hue_shift, saturation, value };
      if (layer !== undefined) params.layer = layer;
      if (frame !== undefined) params.frame = frame;
      if (frames !== undefined) params.frames = frames;
      if (from_frame !== undefined) params.from_frame = from_frame;
      if (to_frame !== undefined) params.to_frame = to_frame;
      if (tag !== undefined) params.tag = tag;
      if (all_frames !== undefined) params.all_frames = all_frames;
      const result = await sendCommand("adjust_hsv", params);
      if (result.success && result.data) {
        const fp = result.data.frames_processed ?? 1;
        return {
          content: [
            {
              type: "text" as const,
              text: `✅ Adjusted HSV on ${result.data.modified_pixels} pixels (Hue: ${hue_shift}°, Sat: ${saturation}x, Val: ${value}x) across ${fp} frame(s) on layer ${result.data.layer}`,
            },
          ],
        };
      }
      return { content: [{ type: "text" as const, text: `❌ ${result.error}` }] };
    }
  );

  server.tool(
    "get_palette_colors",
    "Get all colors in the currently active palette. Returns the palette name, dimensions, and all color swatches with their indices.",
    {},
    async () => {
      const result = await sendCommand("get_palette_colors", {});
      if (result.success && result.data) {
        const d = result.data;
        const colors = d.colors as Array<{ index: number; color: string }>;
        const colorList = colors
          .map((c) => `  [${c.index}] ${c.color}`)
          .join("\n");
        return {
          content: [
            {
              type: "text" as const,
              text: `Palette: ${d.palette_name} (${d.width}×${d.height})\n${colorList}`,
            },
          ],
        };
      }
      return {
        content: [
          { type: "text" as const, text: `❌ ${result.error}` },
        ],
      };
    }
  );

  server.tool(
    "create_palette",
    "Create a new palette, with optional batch colors array to populate swatches in a single tool call.",
    {
      name: z.string().describe("Name of the new palette"),
      width: coerceInt(1).default(8).describe("Palette width"),
      height: coerceInt(1).default(8).describe("Palette height"),
      is_global: coerceBool().default(true).describe("If true, saves globally. If false, saves to project."),
      colors: safeJsonArray(z.string()).optional().describe("Optional array of hex color strings to populate immediately in batch (e.g. ['#1a1a2e', '#16213e', '#0f3460', '#e94560'])"),
    },
    async ({ name, width, height, is_global, colors }) => {
      const result = await sendCommand("create_palette", { name, width, height, is_global, colors });
      const finalW = result.data?.width ?? width;
      const finalH = result.data?.height ?? height;
      return {
        content: [
          {
            type: "text" as const,
            text: result.success
              ? `✅ Palette "${name}" created (${finalW}x${finalH})${result.data?.colors_added ? ` with ${result.data.colors_added} colors` : ""}`
              : `❌ ${result.error}`,
          },
        ],
      };
    }
  );

  server.tool(
    "add_palette_color",
    "Add one or multiple colors to the currently active palette in batch.",
    {
      color: z.string().optional().describe("Single color hex string to add (e.g. '#ff0000')"),
      colors: safeJsonArray(z.string()).optional().describe("Optional array of hex color strings to add in bulk (e.g. ['#ff0000', '#00ff00', '#0000ff'])"),
    },
    async ({ color, colors }) => {
      const result = await sendCommand("add_palette_color", { color, colors });
      return {
        content: [
          {
            type: "text" as const,
            text: result.success
              ? `✅ Added ${result.data?.colors_added ?? 1} color(s) to palette "${result.data?.palette_name}"`
              : `❌ ${result.error}`,
          },
        ],
      };
    }
  );

  server.tool(
    "set_palette_color",
    "Set the color at a specific index in the currently active palette.",
    {
      index: coerceInt(0).describe("Index in the palette"),
      color: z.string().describe("Color hex string"),
    },
    async ({ index, color }) => {
      const result = await sendCommand("set_palette_color", { index, color });
      return {
        content: [
          {
            type: "text" as const,
            text: result.success ? `✅ Color at index ${index} set to ${color}` : `❌ ${result.error}`,
          },
        ],
      };
    }
  );

  server.tool(
    "list_palettes",
    "List all available palettes in Pixelorama (both global and project palettes), including dimensions, color count, and which one is active.",
    {},
    async () => {
      const result = await sendCommand("list_palettes", {});
      if (result.success && result.data) {
        const d = result.data;
        const palettes = (d.palettes || []) as Array<{
          name: string;
          width: number;
          height: number;
          colors_count: number;
          is_global: boolean;
          is_active: boolean;
        }>;
        if (palettes.length === 0) {
          return { content: [{ type: "text" as const, text: "No palettes found." }] };
        }
        const lines = palettes.map(
          (p) =>
            `• ${p.is_active ? "⭐ [ACTIVE] " : ""}${p.name} (${p.width}x${p.height}, ${p.colors_count} colors, ${p.is_global ? "global" : "project"})`
        );
        return {
          content: [
            {
              type: "text" as const,
              text: `Palettes (${palettes.length} total, active: "${d.active_palette}"):\n${lines.join("\n")}`,
            },
          ],
        };
      }
      return { content: [{ type: "text" as const, text: `❌ ${result.error}` }] };
    }
  );

  server.tool(
    "switch_palette",
    "Switch the active palette in Pixelorama by name.",
    {
      name: z.string().describe("The name of the palette to switch to"),
    },
    async ({ name }) => {
      const result = await sendCommand("switch_palette", { name });
      if (result.success && result.data) {
        const d = result.data;
        return {
          content: [
            {
              type: "text" as const,
              text: `✅ Switched to palette "${d.name}" (${d.width}x${d.height}, ${d.colors_count} colors, ${d.is_global ? "global" : "project"})`,
            },
          ],
        };
      }
      return { content: [{ type: "text" as const, text: `❌ ${result.error}` }] };
    }
  );

  server.tool(
    "delete_palette",
    "Delete a palette by name from Pixelorama.",
    {
      name: z.string().describe("The name of the palette to delete"),
    },
    async ({ name }) => {
      const result = await sendCommand("delete_palette", { name });
      if (result.success && result.data) {
        return {
          content: [
            {
              type: "text" as const,
              text: `✅ ${result.data.message || `Palette "${name}" deleted`}`,
            },
          ],
        };
      }
      return { content: [{ type: "text" as const, text: `❌ ${result.error}` }] };
    }
  );

  server.tool(
    "get_palette_usage",
    "Analyze the palette usage of the canvas (or a specific layer) and return an exact histogram of top colors used, total pixel counts, and percentages.",
    {
      all_layers: coerceBool().default(true).describe("If true, analyzes the full composite of all visible layers. If false, analyzes only the specified or active layer."),
      layer: layerHandleSchema,
      frame: coerceInt(0).optional().describe("Target frame index to analyze (defaults to active frame)"),
      top: coerceInt(1, 256).default(32).describe("Maximum number of top colors to return in detailed listing (defaults to 32)"),
    },
    async ({ all_layers, layer, frame, top }) => {
      const result = await sendCommand("get_palette_usage", { all_layers, layer, frame, top });
      if (result.success && result.data) {
        const d = result.data;
        const colorList = (d.colors as Array<{ color: string; count: number; percentage: number }>) || [];
        const topLimit = top ?? 32;
        const displayed = colorList.slice(0, topLimit);
        let colorsText = displayed
          .map((c) => `  ${c.color}: ${c.count} px (${c.percentage}%)`)
          .join("\n");

        if (d.unique_colors_count > displayed.length) {
          colorsText += `\n  ... and ${d.unique_colors_count - displayed.length} more unique colors.`;
        }

        return {
          content: [
            {
              type: "text" as const,
              text: `🎨 Palette Usage [${d.all_layers ? "Full Canvas Composite" : `Layer ${layer ?? "active"}`}] (${d.unique_colors_count} unique colors, ${d.total_colored_pixels} colored pixels):\n${colorsText}`,
            },
          ],
        };
      }
      return { content: [{ type: "text" as const, text: `❌ ${result.error}` }] };
    }
  );

  server.tool(
    "clean_isolated_pixels",
    "Safely clean isolated stray pixels and/or absorb noisy interior color orphans from an immutable snapshot (never punches holes into eyes/specular glints or cascades deletions). Supports multi-frame ranges, dithering preservation, color allowlists, and dry-run preview.",
    {
      mode: z
        .enum(["stray_only", "absorb_interior", "both"])
        .default("stray_only")
        .describe("'stray_only' (default): erase only floating isolated specks with 0 opaque neighbors; 'absorb_interior': absorb 1px interior color orphans into their majority 4-neighbor color (never punching holes); 'both': perform both."),
      connectivity: coerceInt(4, 8)
        .default(8)
        .describe("Neighborhood connectivity for floating stray check: 8 (default, preserves diagonal strokes) or 4"),
      preserve_colors: safeJsonArray(z.string())
        .optional()
        .describe("Optional list of hex colors to never touch (e.g. eye pupils or specular glints like ['#ffffff'])"),
      preserve_dithering: coerceBool()
        .default(true)
        .describe("When true (default), preserves intentional 2x2 / checkerboard dither pixels during interior orphan absorption"),
      dry_run: coerceBool()
        .default(false)
        .describe("If true, reports how many pixels would be cleaned without modifying the canvas"),
      layer: layerHandleSchema,
      frame: coerceInt(0).optional().describe("Optional target frame index (defaults to active frame)"),
      ...frameRangeFields,
    },
    async ({
      mode,
      connectivity,
      preserve_colors,
      preserve_dithering,
      dry_run,
      layer,
      frame,
      frames,
      from_frame,
      to_frame,
      tag,
      all_frames,
    }) => {
      const params: Record<string, unknown> = { mode, connectivity, preserve_dithering, dry_run };
      if (preserve_colors !== undefined) params.preserve_colors = preserve_colors;
      if (layer !== undefined) params.layer = layer;
      if (frame !== undefined) params.frame = frame;
      if (frames !== undefined) params.frames = frames;
      if (from_frame !== undefined) params.from_frame = from_frame;
      if (to_frame !== undefined) params.to_frame = to_frame;
      if (tag !== undefined) params.tag = tag;
      if (all_frames !== undefined) params.all_frames = all_frames;
      const result = await sendCommand("clean_isolated_pixels", params);
      if (result.success && result.data) {
        const d = result.data;
        const prefix = d.dry_run ? "🔍 [Dry Run] Would clean" : "✅ Cleaned";
        return {
          content: [
            {
              type: "text" as const,
              text: `${prefix} ${d.isolated_pixels_cleaned} pixel(s) (${d.strays_removed ?? 0} floating strays erased, ${d.orphans_absorbed ?? 0} interior orphans absorbed) [mode: ${d.mode}, frames: ${d.frames_processed ?? 1}, layer: ${d.layer ?? 0}]`,
            },
          ],
        };
      }
      return { content: [{ type: "text" as const, text: `❌ ${result.error}` }] };
    }
  );

  server.tool(
    "remap_to_palette",
    "Perceptually quantize and snap all pixels on one or multiple animation frames to the closest color in a named Pixelorama palette (e.g. 'active') or explicit hex color array using OKLab perceptual distance. Supports optional Bayer 4x4 ordered dithering and binary alpha snapping.",
    {
      palette: z
        .string()
        .optional()
        .describe("Named Pixelorama palette (or 'active' for the currently active palette)"),
      palette_colors: safeJsonArray(z.string())
        .optional()
        .describe("Explicit array of hex colors to quantize onto (e.g. ['#1a1c2c', '#f4f4f4', '#b13e53'])"),
      dither: coerceBool()
        .default(false)
        .describe("Apply subtle Bayer 4x4 ordered dithering during OKLab quantization"),
      dither_strength: coerceFloat(0, 1)
        .default(0.35)
        .describe("Ordered dither strength (0.0..1.0, default: 0.35)"),
      alpha_mode: z
        .enum(["preserve", "snap_binary"])
        .default("preserve")
        .describe("'preserve' keeps source alpha; 'snap_binary' snaps semi-transparent pixels to 0% or 100% alpha"),
      alpha_threshold: coerceFloat(0.01, 0.99)
        .default(0.5)
        .describe("Alpha cutoff threshold for alpha_mode='snap_binary' (default: 0.5)"),
      layer: layerHandleSchema,
      frame: coerceInt(0).optional().describe("Optional target frame index (defaults to active frame)"),
      ...frameRangeFields,
    },
    async ({
      palette,
      palette_colors,
      dither,
      dither_strength,
      alpha_mode,
      alpha_threshold,
      layer,
      frame,
      frames,
      from_frame,
      to_frame,
      tag,
      all_frames,
    }) => {
      const params: Record<string, unknown> = { dither, dither_strength, alpha_mode, alpha_threshold };
      if (palette !== undefined) params.palette = palette;
      if (palette_colors !== undefined) params.palette_colors = palette_colors;
      if (layer !== undefined) params.layer = layer;
      if (frame !== undefined) params.frame = frame;
      if (frames !== undefined) params.frames = frames;
      if (from_frame !== undefined) params.from_frame = from_frame;
      if (to_frame !== undefined) params.to_frame = to_frame;
      if (tag !== undefined) params.tag = tag;
      if (all_frames !== undefined) params.all_frames = all_frames;
      const result = await sendCommand("remap_to_palette", params);
      return {
        content: [
          {
            type: "text" as const,
            text: result.success
              ? `✅ Remapped ${result.data?.remapped_pixels} pixels to ${result.data?.palette_size}-color palette "${result.data?.palette_name ?? "custom"}" (OKLab${dither ? " + Bayer dither" : ""}, alpha: ${alpha_mode}) across ${result.data?.frames_processed ?? 1} frame(s) on layer ${result.data?.layer ?? 0}`
              : `❌ ${result.error}`,
          },
        ],
      };
    }
  );
}
