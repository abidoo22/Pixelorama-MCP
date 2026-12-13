import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { sendCommand } from "../bridge/pixelorama_client.js";
import { coerceInt, coerceFloat, coerceBool, safeJsonArray, layerHandleSchema } from "../utils/schema_helpers.js";
import { resolveSafeInputFile } from "../utils/path_guard.js";

const BUILTIN_QUANT_PALETTES: Record<string, string[]> = {
  pico8: [
    "#000000", "#1d2b53", "#7e2553", "#008751", "#ab5236", "#5f574f", "#c2c3c7", "#fff1e8",
    "#ff004d", "#ffa300", "#ffec27", "#00e436", "#29adff", "#83769c", "#ff77a8", "#ffccaa",
  ],
  gameboy: ["#0f380f", "#306230", "#8bac0f", "#9bbc0f"],
  nes: ["#000000", "#6060ff", "#d82800", "#fc9838", "#f8f8f8", "#503000", "#009038", "#fce038"],
};

export function registerImporterTools(server: McpServer): void {
  server.tool(
    "import_image",
    "Import any PNG (including indexed/palette PNGs and grayscale), WebP, JPG, or BMP image natively via Godot Image.load_from_file() in a single atomic undoable commit. Supports border flood-fill background removal (preserves interior highlights!), nearest or majority-vote pixel-art downscaling, and OKLab palette quantization (built-in retro presets or any named Pixelorama palette like 'active').",
    {
      file_path: z.string().describe("Absolute file path to the image (.png, .webp, .jpg, .jpeg, .bmp)"),
      target_width: coerceInt(1, 2048)
        .optional()
        .describe("Optional target width in pixels to resize/downscale the sprite"),
      target_height: coerceInt(1, 2048)
        .optional()
        .describe("Optional target height in pixels to resize/downscale the sprite"),
      downscale_mode: z
        .enum(["nearest", "majority"])
        .default("nearest")
        .describe("Downscaling mode: 'nearest' (default) or 'majority' (majority-vote pixel-art downscaler)"),
      remove_background: coerceBool()
        .default(false)
        .describe("If true, strips contiguous background connected to image borders via OKLab flood-fill (protects matching interior pixels)"),
      bg_color: z
        .string()
        .optional()
        .describe("Optional explicit background hex color to strip (defaults to top-left corner pixel)"),
      tolerance: coerceFloat(0, 100)
        .default(8)
        .describe("Background removal tolerance: 0..1 OKLab distance (or 0..100 legacy scale auto-normalized)"),
      banned_colors: safeJsonArray(z.string())
        .optional()
        .describe("Deprecated legacy alias (ignored in border flood-fill unless bg_color is unset; first color used as bg_color)"),
      palette: z
        .string()
        .optional()
        .describe("Optional palette to quantize colors to ('pico8', 'gameboy', 'nes', 'active', or any Pixelorama palette name)"),
      palette_colors: safeJsonArray(z.string())
        .optional()
        .describe("Optional custom hex color array to quantize onto"),
      create_new_canvas: coerceBool()
        .default(true)
        .describe("If true, creates a new canvas sized to the imported image. If false, draws onto current canvas."),
      canvas_name: z
        .string()
        .default("Imported Sprite")
        .describe("Canvas name if creating a new canvas"),
      offset_x: coerceInt(-2048, 2048).optional().describe("Optional X placement offset when importing into an existing canvas"),
      offset_y: coerceInt(-2048, 2048).optional().describe("Optional Y placement offset when importing into an existing canvas"),
      layer: layerHandleSchema.describe("Optional target layer index, ID, or name"),
      frame: coerceInt(0).optional().describe("Optional target frame index"),
      clear_layer: coerceBool().optional().describe("Clear target cel before placing imported image"),
      fit_to_canvas: coerceBool().optional().describe("Fit imported image to existing canvas size when create_new_canvas=false"),
    },
    async ({
      file_path,
      target_width,
      target_height,
      downscale_mode,
      remove_background,
      bg_color,
      tolerance,
      banned_colors,
      palette,
      palette_colors,
      create_new_canvas,
      canvas_name,
      offset_x,
      offset_y,
      layer,
      frame,
      clear_layer,
      fit_to_canvas,
    }) => {
      let safeFilePath: string;
      try {
        safeFilePath = resolveSafeInputFile(
          file_path,
          [".png", ".webp", ".jpg", ".jpeg", ".bmp"],
          undefined,
          "file_path"
        );
      } catch (err) {
        return {
          content: [{ type: "text" as const, text: `❌ ${err instanceof Error ? err.message : String(err)}` }],
        };
      }

      let createdCanvas = false;
      if (create_new_canvas) {
        const createRes = await sendCommand("create_canvas", {
          width: target_width ?? 64,
          height: target_height ?? 64,
          name: canvas_name,
        });
        if (!createRes.success) {
          return {
            content: [{ type: "text" as const, text: `❌ Failed to create canvas for import: ${createRes.error}` }],
          };
        }
        createdCanvas = true;
      }

      // Normalize legacy 1..100 tolerance scale to OKLab 0..1 while keeping 0..0.99 as direct OKLab distance
      const bgTol = tolerance >= 1.0 ? Math.min(1.0, tolerance / 100.0) : tolerance;

      const params: Record<string, unknown> = {
        path: safeFilePath,
        downscale_mode,
        remove_bg: remove_background,
        bg_tolerance: bgTol,
        resize_canvas: create_new_canvas,
      };
      if (target_width !== undefined) params.target_width = target_width;
      if (target_height !== undefined) params.target_height = target_height;
      if (bg_color !== undefined) {
        params.bg_color = bg_color;
      } else if (banned_colors && banned_colors.length > 0) {
        params.bg_color = banned_colors[0];
      }
      if (palette_colors && palette_colors.length > 0) {
        params.palette_colors = palette_colors;
      } else if (palette && palette.trim() !== "") {
        const key = palette.trim().toLowerCase();
        if (BUILTIN_QUANT_PALETTES[key]) {
          params.palette_colors = BUILTIN_QUANT_PALETTES[key];
        } else {
          params.palette = palette;
        }
      }
      if (offset_x !== undefined) params.offset_x = offset_x;
      if (offset_y !== undefined) params.offset_y = offset_y;
      if (layer !== undefined && !create_new_canvas) params.layer = layer;
      if (frame !== undefined && !create_new_canvas) params.frame = frame;
      if (clear_layer !== undefined) params.clear_layer = clear_layer;
      if (fit_to_canvas !== undefined) params.fit_to_canvas = fit_to_canvas;

      const res = await sendCommand("import_image", params);
      if (!res.success || !res.data) {
        if (createdCanvas) {
          await sendCommand("close_canvas", { replace_with_blank: true });
        }
        return {
          content: [{ type: "text" as const, text: `❌ Failed to import image: ${res.error ?? "Unknown error"}` }],
        };
      }

      await sendCommand("fit_viewport", {});
      const d = res.data;
      const orig = d.original_size as number[];
      const imp = d.imported_size as number[];
      return {
        content: [
          {
            type: "text" as const,
            text: `✅ Image imported natively: "${file_path}"\n- Dimensions: ${imp[0]}×${imp[1]} px (source: ${orig[0]}×${orig[1]} px, mode: ${downscale_mode})\n- Opaque pixels drawn: ${d.pixels_drawn}\n- Border bg removal: ${d.remove_bg ? "Yes" : "No"}\n- Palette quantization: ${d.quantized_colors > 0 ? `${d.quantized_colors} colors (${palette ?? "custom"})` : "original"}`,
          },
        ],
      };
    }
  );

  server.tool(
    "import_spritesheet",
    "Slice an external spritesheet (e.g. 128×32 into 4 frames of 32×32) and import each tile as a sequential animation frame in Pixelorama.",
    {
      path: z.string().describe("Absolute file path to the spritesheet image on disk"),
      frame_width: coerceInt(1).default(32).describe("Width of a single animation frame in pixels"),
      frame_height: coerceInt(1).default(32).describe("Height of a single animation frame in pixels"),
      start_frame: coerceInt(0).default(0).describe("Starting frame index in timeline to place imported frames"),
      max_frames: coerceInt(1).optional().describe("Maximum number of frames to import (omit for all)"),
      layer: layerHandleSchema.describe("Target layer index, stable layer ID, or layer name to import frames onto (defaults to active layer)"),
    },
    async ({ path, frame_width, frame_height, start_frame, max_frames, layer }) => {
      let safePath: string;
      try {
        safePath = resolveSafeInputFile(path, [".png", ".webp", ".jpg", ".jpeg", ".bmp"], undefined, "path");
      } catch (err) {
        return {
          content: [{ type: "text" as const, text: `❌ ${err instanceof Error ? err.message : String(err)}` }],
        };
      }

      const params: Record<string, unknown> = {
        path: safePath,
        frame_width,
        frame_height,
        start_frame,
      };
      if (max_frames !== undefined) params.max_frames = max_frames;
      if (layer !== undefined) params.layer = layer;

      const result = await sendCommand("import_spritesheet", params);
      return {
        content: [
          {
            type: "text" as const,
            text: result.success
              ? `✅ Spritesheet imported: ${result.data?.frames_imported} frames (${frame_width}×${frame_height}, ${result.data?.columns} cols × ${result.data?.rows} rows). Total project frames: ${result.data?.total_frames}`
              : `❌ ${result.error}`,
          },
        ],
      };
    }
  );
}
