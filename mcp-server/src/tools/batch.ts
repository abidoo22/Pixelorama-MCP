/**
 * Batch Command Execution Tool
 *
 * Executes an ordered list of Pixelorama commands inside Godot in a single
 * MCP / HTTP round-trip, drastically cutting multi-frame setup latency while
 * strictly enforcing path_guard.ts security checks and tool allowlisting.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import * as nodePath from "path";
import { sendCommand } from "../bridge/pixelorama_client.js";
import { coerceBool, safeJsonArray, MAX_FLAT_PIXEL_ELEMENTS } from "../utils/schema_helpers.js";
import { resolveSafeDirectory, resolveSafeOutputFile, sanitizeAssetName } from "../utils/path_guard.js";

const MAX_BATCH_OPS = 200;

const ALLOWED_IN_EDITOR_TOOLS = new Set<string>([
  // Canvas & viewport
  "create_canvas",
  "get_canvas_info",
  "list_canvases",
  "switch_canvas",
  "close_canvas",
  "rename_canvas",
  "fit_viewport",
  "crop_to_content",
  "scale_canvas",
  "resize_canvas",
  "set_tile_mode",
  "set_symmetry_guide",
  "set_onion_skinning",
  // Drawing & procedural
  "undo",
  "redo",
  "draw_pixel",
  "draw_pixels",
  "draw_pixels_fast",
  "draw_rect",
  "draw_line",
  "draw_path",
  "draw_curve",
  "draw_9slice",
  "draw_polygon",
  "draw_ellipse",
  "draw_text",
  "fill_area",
  "apply_outline",
  "apply_dithering",
  "apply_drop_shadow",
  "apply_glow",
  "apply_gradient",
  "check_seamless_tile",
  "mirror_layer",
  "transform_cel",
  "align_cel",
  "rotate_cel",
  // Inspection & QA
  "get_pixel",
  "get_pixels",
  "get_region",
  "get_layer_markers",
  "get_palette_usage",
  "clean_isolated_pixels",
  "validate_sprite",
  "audit_pixel_art",
  "get_history",
  "get_canvas_snapshot",
  // Color & palette
  "set_color",
  "get_color",
  "color_replace",
  "adjust_hsv",
  "remap_to_palette",
  "get_palette_colors",
  "create_palette",
  "add_palette_color",
  "set_palette_color",
  "list_palettes",
  "switch_palette",
  "delete_palette",
  // Layers
  "add_layer",
  "duplicate_layer",
  "merge_layers",
  "create_layer_group",
  "delete_layer",
  "get_layers",
  "set_layer_opacity",
  "set_layer_blend_mode",
  "set_layer_clipping_mask",
  "set_layer_locked",
  "set_layer_parent",
  "set_layer_visibility",
  "set_layer_name",
  "reorder_layers",
  // Frames, cels & tags
  "add_frame",
  "delete_frame",
  "duplicate_frame",
  "set_frame_duration",
  "switch_frame",
  "get_frames",
  "get_fps",
  "set_fps",
  "reverse_frames",
  "tween_cel",
  "add_animation_tag",
  "get_animation_tags",
  "delete_animation_tag",
  "switch_cel",
  "copy_cel",
  "clear_cel",
  // Selection
  "select_rect",
  "select_by_color",
  "invert_selection",
  "transform_selection",
  "select_all",
  "deselect",
]);

const GUARDED_FILE_OUTPUT_TOOLS = new Set<string>([
  "save_project",
  "export_image",
  "export_animation",
  "export_gif",
  "export_apng",
  "export_aseprite_json",
]);

function checkPixelArrayLimit(index: number, tool: string, fieldName: string, raw: unknown): void {
  let arr: unknown = raw;
  if (typeof raw === "string") {
    try {
      arr = JSON.parse(raw);
    } catch {
      return;
    }
  }
  if (Array.isArray(arr) && arr.length > MAX_FLAT_PIXEL_ELEMENTS) {
    throw new Error(
      `operations[${index}] (${tool}): '${fieldName}' array length (${arr.length}) exceeds maximum safe limit (${MAX_FLAT_PIXEL_ELEMENTS} elements).`
    );
  }
}

function assertOptionalString(index: number, tool: string, field: string, value: unknown): string {
  if (value === undefined) return "";
  if (typeof value !== "string") {
    throw new Error(`operations[${index}] (${tool}): '${field}' must be a string.`);
  }
  return value.trim();
}

function sanitizeBatchOperation(
  index: number,
  rawTool: string,
  rawParams: Record<string, unknown>
): { tool: string; params: Record<string, unknown> } {
  const tool = rawTool.trim();
  const params: Record<string, unknown> = { ...rawParams };

  if (tool === "batch_commands" || tool === "eval_gdscript") {
    throw new Error(`operations[${index}]: Tool '${tool}' is not permitted inside batch_commands.`);
  }

  if (!ALLOWED_IN_EDITOR_TOOLS.has(tool) && !GUARDED_FILE_OUTPUT_TOOLS.has(tool)) {
    throw new Error(`operations[${index}]: Tool '${tool}' is not allowed inside batch_commands.`);
  }

  if (tool === "draw_pixels_fast" || tool === "draw_pixels") {
    checkPixelArrayLimit(index, tool, "data", params.data);
    checkPixelArrayLimit(index, tool, "flat_pixels", params.flat_pixels);
    checkPixelArrayLimit(index, tool, "pixels", params.pixels);
  }

  if (tool === "save_project") {
    if (params.path !== undefined) {
      const p = assertOptionalString(index, tool, "path", params.path);
      if (p !== "") {
        params.path = resolveSafeOutputFile(p, [".pxo"], `operations[${index}].params.path`);
      }
    }
  } else if (tool === "export_image") {
    const p = assertOptionalString(index, tool, "path", params.path);
    if (p === "") {
      throw new Error(`operations[${index}] (export_image): Missing required 'path'.`);
    }
    params.path = resolveSafeOutputFile(p, [".png"], `operations[${index}].params.path`);
  } else if (tool === "export_gif") {
    const p = assertOptionalString(index, tool, "path", params.path);
    if (p === "") {
      throw new Error(`operations[${index}] (export_gif): Missing required 'path'.`);
    }
    params.path = resolveSafeOutputFile(p, [".gif"], `operations[${index}].params.path`);
  } else if (tool === "export_apng") {
    const p = assertOptionalString(index, tool, "path", params.path);
    if (p === "") {
      throw new Error(`operations[${index}] (export_apng): Missing required 'path'.`);
    }
    params.path = resolveSafeOutputFile(p, [".apng", ".png"], `operations[${index}].params.path`);
  } else if (tool === "export_aseprite_json") {
    const dirStr = assertOptionalString(index, tool, "target_dir", params.target_dir);
    if (dirStr === "") {
      throw new Error(`operations[${index}] (export_aseprite_json): Missing required 'target_dir'.`);
    }
    const safeDir = resolveSafeDirectory(dirStr, `operations[${index}].params.target_dir`);
    params.target_dir = safeDir;
    const rawBase = assertOptionalString(index, tool, "base_name", params.base_name);
    if (rawBase !== "") {
      const safeBase = sanitizeAssetName(rawBase, `operations[${index}].params.base_name`);
      resolveSafeOutputFile(nodePath.join(safeDir, `${safeBase}.png`), [".png"], `operations[${index}].params.base_name`);
      resolveSafeOutputFile(nodePath.join(safeDir, `${safeBase}.json`), [".json"], `operations[${index}].params.base_name`);
      params.base_name = safeBase;
    }
  } else if (tool === "export_animation") {
    const mode = params.mode === undefined ? "frames" : assertOptionalString(index, tool, "mode", params.mode);
    const exactPath = assertOptionalString(index, tool, "exact_path", params.exact_path);
    const exactFilename = assertOptionalString(index, tool, "exact_filename", params.exact_filename);
    if (exactPath !== "") {
      if (mode !== "spritesheet") {
        throw new Error(`operations[${index}] (export_animation): 'exact_path' is only supported in 'spritesheet' mode.`);
      }
      const norm = exactPath.toLowerCase().endsWith(".png") ? exactPath : `${exactPath}.png`;
      params.exact_path = resolveSafeOutputFile(norm, [".png"], `operations[${index}].params.exact_path`);
    } else {
      const dirStr = assertOptionalString(index, tool, "path", params.path);
      if (dirStr === "") {
        throw new Error(`operations[${index}] (export_animation): Missing required 'path' directory.`);
      }
      const safeDir = resolveSafeDirectory(dirStr, `operations[${index}].params.path`);
      params.path = safeDir;
      if (exactFilename !== "") {
        if (mode !== "spritesheet") {
          throw new Error(`operations[${index}] (export_animation): 'exact_filename' is only supported in 'spritesheet' mode.`);
        }
        const cleanFn = sanitizeAssetName(exactFilename, `operations[${index}].params.exact_filename`);
        const pngName = cleanFn.toLowerCase().endsWith(".png") ? cleanFn : `${cleanFn}.png`;
        params.exact_path = resolveSafeOutputFile(
          nodePath.join(safeDir, pngName),
          [".png"],
          `operations[${index}].params.exact_filename`
        );
        delete params.exact_filename;
      } else if (params.prefix !== undefined) {
        const rawPrefix = assertOptionalString(index, tool, "prefix", params.prefix);
        if (rawPrefix !== "") {
          params.prefix = sanitizeAssetName(rawPrefix, `operations[${index}].params.prefix`);
        }
      }
    }
  }

  return { tool, params };
}

export function registerBatchTools(server: McpServer): void {
  server.tool(
    "batch_commands",
    "Execute an ordered sequence of Pixelorama tool commands inside Godot in a single MCP/HTTP round-trip (max 200 operations). Ideal for setting up multi-frame animations, copying/nudging cels, tagging ranges, applying outlines/dithering, and exporting multiple tags without per-call round-trip overhead. Disallows nested 'batch_commands' and 'eval_gdscript'; file-output paths are strictly validated by path_guard.",
    {
      operations: safeJsonArray(
        z.object({
          tool: z.string().min(1).describe("Tool name to execute (e.g. 'add_frame', 'copy_cel', 'transform_cel', 'add_animation_tag', 'export_animation')"),
          params: z.record(z.any()).optional().default({}).describe("Parameters object for the tool"),
        }),
        1
      ).describe("Ordered array of { tool, params } operations (1..200)"),
      stop_on_error: coerceBool()
        .default(true)
        .describe("If true (default), halts execution at the first failed operation; if false, continues executing remaining operations"),
    },
    async ({ operations, stop_on_error }) => {
      if (operations.length > MAX_BATCH_OPS) {
        return {
          content: [
            {
              type: "text" as const,
              text: `❌ Batch size ${operations.length} exceeds maximum allowed ${MAX_BATCH_OPS} operations per call.`,
            },
          ],
        };
      }

      const sanitizedOps: Array<{ tool: string; params: Record<string, unknown> }> = [];
      try {
        for (let i = 0; i < operations.length; i++) {
          const op = operations[i];
          sanitizedOps.push(sanitizeBatchOperation(i, op.tool, op.params ?? {}));
        }
      } catch (err) {
        return {
          content: [
            {
              type: "text" as const,
              text: `❌ Batch validation failed: ${err instanceof Error ? err.message : String(err)}`,
            },
          ],
        };
      }

      const result = await sendCommand("batch_commands", {
        operations: sanitizedOps,
        stop_on_error,
      });

      const d = result.data;
      if (d && Array.isArray(d.results)) {
        const resList = d.results as Array<{
          index: number;
          tool: string;
          success: boolean;
          data?: Record<string, unknown>;
          error?: string;
        }>;
        const lines: string[] = [
          `${result.success ? "✅" : "⚠️"} Batch executed ${d.executed}/${d.total_requested} operations (${d.succeeded} succeeded, ${d.failed} failed${d.stopped_early ? ", stopped early" : ""}):`,
        ];
        for (const r of resList) {
          if (r.success) {
            let summary = "";
            if (r.data && typeof r.data === "object") {
              const compact: Record<string, unknown> = {};
              const pickKeys = [
                "layer_index",
                "layer_id",
                "new_layer_id",
                "index",
                "frame",
                "frames_processed",
                "new_frame",
                "total_frames",
                "pixels_drawn",
                "drawn",
                "outline_pixels",
                "replaced_pixels",
                "remapped_pixels",
                "isolated_pixels_cleaned",
                "new_size",
                "blend_mode_name",
                "clipping_mask",
                "locked",
                "parent_name",
                "angle",
                "algorithm",
                "status",
                "total_issues",
                "path",
                "png_path",
                "json_path",
              ];
              for (const k of pickKeys) {
                if (r.data[k] !== undefined) compact[k] = r.data[k];
              }
              if (Object.keys(compact).length > 0) {
                summary = ` -> ${JSON.stringify(compact)}`;
              }
            }
            lines.push(`  [${r.index}] ✅ ${r.tool}${summary}`);
          } else {
            lines.push(`  [${r.index}] ❌ ${r.tool}: ${r.error ?? "Failed"}`);
          }
        }
        return { content: [{ type: "text" as const, text: lines.join("\n") }] };
      }

      return {
        content: [
          {
            type: "text" as const,
            text: result.success ? "✅ Batch completed" : `❌ ${result.error}`,
          },
        ],
      };
    }
  );
}
