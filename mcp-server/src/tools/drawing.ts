/**
 * Drawing, Painting & History Tools
 *
 * Tools for drawing pixels, lines, rectangles, ellipses, polygons, flood-filling,
 * and undo/redo operations.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { sendCommand } from "../bridge/pixelorama_client.js";
import { coerceInt, coerceFloat, coerceBool, safeJsonArray, safePointsArray, layerHandleSchema, fastFlatArraySchema, frameRangeFields, MAX_FLAT_PIXEL_ELEMENTS } from "../utils/schema_helpers.js";

export function registerDrawingTools(server: McpServer): void {
  // ── undo ────────────────────────────────────────────────────────────
  server.tool(
    "undo",
    "Undo the last drawing, layer, or cel modification in Pixelorama, returning the action name, affected layer, and remaining history.",
    {},
    async () => {
      const result = await sendCommand("undo", {});
      if (result.success && result.data) {
        const d = result.data;
        const layerIdx =
          d.layer_index ??
          d.active_layer_index ??
          d.target_layer_index ??
          d.active_cursor?.layer ??
          0;
        const layerName =
          d.layer_name ??
          d.active_layer_name ??
          d.target_layer ??
          d.active_cursor?.layer_name ??
          "Layer";
        const frameIdx = d.frame ?? d.active_cursor?.frame ?? 0;
        const info = `↩️ ${d.message ?? "Undone action"} [action: "${d.action}", layer: ${layerIdx} ("${layerName}"), frame: ${frameIdx}] (history: ${d.has_undo ? "more undo available" : "start of history"})`;
        return { content: [{ type: "text" as const, text: info }] };
      }
      return {
        content: [
          {
            type: "text" as const,
            text: result.success
              ? `↩️ ${result.data?.message ?? "Undone last action"}`
              : `❌ ${result.error}`,
          },
        ],
      };
    }
  );

  // ── redo ────────────────────────────────────────────────────────────
  server.tool(
    "redo",
    "Redo the previously undone action in Pixelorama, returning the restored action, affected layer, and remaining history.",
    {},
    async () => {
      const result = await sendCommand("redo", {});
      if (result.success && result.data) {
        const d = result.data;
        const layerIdx =
          d.layer_index ??
          d.active_layer_index ??
          d.target_layer_index ??
          d.active_cursor?.layer ??
          0;
        const layerName =
          d.layer_name ??
          d.active_layer_name ??
          d.target_layer ??
          d.active_cursor?.layer_name ??
          "Layer";
        const frameIdx = d.frame ?? d.active_cursor?.frame ?? 0;
        const info = `↪️ ${d.message ?? "Redone action"} [action: "${d.action}", layer: ${layerIdx} ("${layerName}"), frame: ${frameIdx}] (history: ${d.has_redo ? "more redo available" : "latest action"})`;
        return { content: [{ type: "text" as const, text: info }] };
      }
      return {
        content: [
          {
            type: "text" as const,
            text: result.success
              ? `↪️ ${result.data?.message ?? "Redone action"}`
              : `❌ ${result.error}`,
          },
        ],
      };
    }
  );

  // ── get_pixel ───────────────────────────────────────────────────────
  server.tool(
    "get_pixel",
    "Directly inspect the color at coordinates (x, y) on a cel. Returns exact hex and RGBA values.",
    {
      x: coerceInt().describe("X coordinate"),
      y: coerceInt().describe("Y coordinate"),
      layer: layerHandleSchema,
      frame: coerceInt().optional().describe("Optional target frame index (defaults to active frame)"),
    },
    async ({ x, y, layer, frame }) => {
      const result = await sendCommand("get_pixel", { x, y, layer, frame });
      if (result.success && result.data) {
        return {
          content: [
            {
              type: "text" as const,
              text: `🔍 Pixel at (${x}, ${y}): ${result.data.color} (R:${result.data.r} G:${result.data.g} B:${result.data.b} A:${result.data.a}) [frame:${result.data.frame}, layer:${result.data.layer}]`,
            },
          ],
        };
      }
      return {
        content: [{ type: "text" as const, text: `❌ ${result.error}` }],
      };
    }
  );

  // ── get_pixels ──────────────────────────────────────────────────────
  server.tool(
    "get_pixels",
    "Batch inspect multiple pixel coordinates in one call. Returns exact colors for each coordinate.",
    {
      coords: safeJsonArray(
        z.object({
          x: coerceInt().describe("X coordinate"),
          y: coerceInt().describe("Y coordinate"),
        }),
        1
      ).describe("Array of coordinate objects [{x, y}, ...]"),
      layer: layerHandleSchema,
      frame: coerceInt().optional().describe("Optional target frame index (defaults to active frame)"),
    },
    async ({ coords, layer, frame }) => {
      const result = await sendCommand("get_pixels", { coords, layer, frame });
      if (result.success && result.data) {
        const pixels = result.data.pixels as Array<{ x: number; y: number; color: string | null; error?: string }>;
        const list = pixels
          .map((p) =>
            p.error ? `(${p.x},${p.y}): out_of_bounds` : `(${p.x},${p.y}): ${p.color}`
          )
          .join("\n");
        return {
          content: [
            {
              type: "text" as const,
              text: `🔍 Inspected ${result.data.count} pixels [frame:${result.data.frame}, layer:${result.data.layer}]:\n${list}`,
            },
          ],
        };
      }
      return {
        content: [{ type: "text" as const, text: `❌ ${result.error}` }],
      };
    }
  );

  // ── get_region ──────────────────────────────────────────────────────
  server.tool(
    "get_region",
    "Get a direct 2D matrix of hex colors for a rectangular area (no palette index decoding required). Perfect for checking tile seams and alignment.",
    {
      x: coerceInt().default(0).describe("Top-left X coordinate"),
      y: coerceInt().default(0).describe("Top-left Y coordinate"),
      width: coerceInt(1, 512).default(16).describe("Width of region (max 512)"),
      height: coerceInt(1, 512).default(16).describe("Height of region (max 512)"),
      layer: layerHandleSchema,
      frame: coerceInt().optional().describe("Optional target frame index (defaults to active frame)"),
    },
    async ({ x, y, width, height, layer, frame }) => {
      const result = await sendCommand("get_region", { x, y, width, height, layer, frame });
      if (result.success && result.data) {
        const d = result.data;
        const grid = d.grid as string[][];
        let text = `Region (${d.x},${d.y}) ${d.width}×${d.height} [frame:${d.frame}, layer:${d.layer}]:\n`;
        for (const row of grid) {
          text += row.join(" ") + "\n";
        }
        return {
          content: [{ type: "text" as const, text }],
        };
      }
      return {
        content: [{ type: "text" as const, text: `❌ ${result.error}` }],
      };
    }
  );

  // ── transform_cel ───────────────────────────────────────────────────
  server.tool(
    "transform_cel",
    "Nudge, translate, or offset all pixels on one or more cels by (dx, dy). Supports single 'frame', explicit 'frames' list, 'from_frame'/'to_frame' range, 'tag', or 'all_frames'.",
    {
      dx: coerceInt().describe("Horizontal shift in pixels (+ right, - left)"),
      dy: coerceInt().describe("Vertical shift in pixels (+ down, - up)"),
      wrap_around: coerceBool().default(false).describe("If true, pixels shifted off one edge wrap to the opposite edge (useful for seamless textures)"),
      layer: layerHandleSchema,
      frame: coerceInt().optional().describe("Optional single target frame index (defaults to active frame when no batch selector is given)"),
      ...frameRangeFields,
    },
    async ({ dx, dy, wrap_around, layer, frame, frames, from_frame, to_frame, tag, all_frames }) => {
      const params: Record<string, unknown> = { dx, dy, wrap_around };
      if (layer !== undefined) params.layer = layer;
      if (frame !== undefined) params.frame = frame;
      if (frames !== undefined) params.frames = frames;
      if (from_frame !== undefined) params.from_frame = from_frame;
      if (to_frame !== undefined) params.to_frame = to_frame;
      if (tag !== undefined) params.tag = tag;
      if (all_frames !== undefined) params.all_frames = all_frames;
      const result = await sendCommand("transform_cel", params);
      const count = result.data?.frames_processed ?? 1;
      const frameLabel =
        count > 1
          ? `frames:[${(result.data?.frames as number[]).join(",")}]`
          : `frame:${result.data?.frame}`;
      return {
        content: [
          {
            type: "text" as const,
            text: result.success
              ? `🚀 ${count > 1 ? `${count} cels` : "Cel"} transformed by (${dx}, ${dy}) — ${result.data?.shifted_pixels ?? 0} pixels shifted [${frameLabel}, layer:${result.data?.layer}]`
              : `❌ ${result.error}`,
          },
        ],
      };
    }
  );

  // ── align_cel ───────────────────────────────────────────────────────
  server.tool(
    "align_cel",
    "Align opaque sprite content on one or multiple animation frames to horizontal/vertical anchors or an exact foot/ground baseline_y coordinate. Eliminates animation foot jitter in a single call.",
    {
      horizontal: z
        .enum(["none", "left", "center", "right"])
        .default("none")
        .describe("Horizontal alignment within canvas: 'none', 'left', 'center', or 'right'"),
      vertical: z
        .enum(["none", "top", "center", "bottom"])
        .default("none")
        .describe("Vertical alignment within canvas: 'none', 'top', 'center', or 'bottom' (ignored if baseline_y is set)"),
      margin_x: coerceInt(-512, 512)
        .default(0)
        .describe("Horizontal pixel margin/offset from alignment anchor (default: 0)"),
      margin_y: coerceInt(-512, 512)
        .default(0)
        .describe("Vertical pixel margin/offset from alignment anchor (default: 0)"),
      baseline_y: coerceInt(1, 4096)
        .optional()
        .describe("Exact bottom Y pixel coordinate (exclusive bottom edge) to lock the sprite's feet/ground plane across frames"),
      layer: layerHandleSchema,
      frame: coerceInt(0).optional().describe("Optional single target frame index (defaults to active frame when no batch selector is given)"),
      ...frameRangeFields,
    },
    async ({ horizontal, vertical, margin_x, margin_y, baseline_y, layer, frame, frames, from_frame, to_frame, tag, all_frames }) => {
      const params: Record<string, unknown> = { horizontal, vertical, margin_x, margin_y };
      if (baseline_y !== undefined) params.baseline_y = baseline_y;
      if (layer !== undefined) params.layer = layer;
      if (frame !== undefined) params.frame = frame;
      if (frames !== undefined) params.frames = frames;
      if (from_frame !== undefined) params.from_frame = from_frame;
      if (to_frame !== undefined) params.to_frame = to_frame;
      if (tag !== undefined) params.tag = tag;
      if (all_frames !== undefined) params.all_frames = all_frames;
      const result = await sendCommand("align_cel", params);
      if (result.success && result.data) {
        const d = result.data;
        return {
          content: [
            {
              type: "text" as const,
              text: `📐 Aligned ${d.frames_processed} frame(s) [${(d.frames as number[]).join(",")}] on layer ${d.layer} (horizontal=${d.horizontal}, vertical=${d.vertical}${baseline_y !== undefined ? `, baseline_y=${baseline_y}` : ""})`,
            },
          ],
        };
      }
      return { content: [{ type: "text" as const, text: `❌ ${result.error}` }] };
    }
  );

  // ── rotate_cel ──────────────────────────────────────────────────────
  server.tool(
    "rotate_cel",
    "Rotate pixels on one or multiple animation frames by any arbitrary angle (-360..360°) using Pixelorama's native pixel-art rotation algorithms ('rotsprite', 'clean_edge', 'rotxel', 'nearest'), or lossless exact transpose for 90°/180°/270°.",
    {
      angle: coerceFloat(-360, 360).describe("Rotation angle in degrees clockwise (any float -360..360, e.g. 15, -22.5, 45, 90, 180, 270)"),
      algorithm: z
        .enum(["rotsprite", "clean_edge", "rotxel", "nearest"])
        .default("rotsprite")
        .describe("Pixel-art rotation algorithm for non-90° angles: 'rotsprite' (Scale3x + NN, default), 'clean_edge' (GPU cleanEdge shader), 'rotxel' (pixel-aware rotxel), or 'nearest'"),
      pivot_x: coerceFloat()
        .optional()
        .describe("Optional X pivot coordinate in canvas pixels (defaults to content bounding-box center)"),
      pivot_y: coerceFloat()
        .optional()
        .describe("Optional Y pivot coordinate in canvas pixels (defaults to content bounding-box center)"),
      layer: layerHandleSchema,
      frame: coerceInt(0).optional().describe("Optional single target frame index (defaults to active frame)"),
      ...frameRangeFields,
    },
    async ({ angle, algorithm, pivot_x, pivot_y, layer, frame, frames, from_frame, to_frame, tag, all_frames }) => {
      const params: Record<string, unknown> = { angle, algorithm };
      if (pivot_x !== undefined) params.pivot_x = pivot_x;
      if (pivot_y !== undefined) params.pivot_y = pivot_y;
      if (layer !== undefined) params.layer = layer;
      if (frame !== undefined) params.frame = frame;
      if (frames !== undefined) params.frames = frames;
      if (from_frame !== undefined) params.from_frame = from_frame;
      if (to_frame !== undefined) params.to_frame = to_frame;
      if (tag !== undefined) params.tag = tag;
      if (all_frames !== undefined) params.all_frames = all_frames;
      const result = await sendCommand("rotate_cel", params);
      return {
        content: [
          {
            type: "text" as const,
            text: result.success
              ? `🔄 Rotated ${result.data?.frames_processed ?? 1} frame(s) by ${angle}° (algorithm: ${algorithm}) on [frame:${result.data?.frame}, layer:${result.data?.layer}]`
              : `❌ ${result.error}`,
          },
        ],
      };
    }
  );

  // ── draw_pixel ──────────────────────────────────────────────────────
  server.tool(
    "draw_pixel",
    "Set a single pixel at the given (x, y) coordinates to the specified RGBA color.",
    {
      x: coerceInt().describe("X coordinate (0-based, left to right)"),
      y: coerceInt().describe("Y coordinate (0-based, top to bottom)"),
      color: z
        .string()
        .describe("Pixel color as hex string (e.g. '#FF5733', '#00FF00FF')"),
      alpha: coerceFloat()
        .optional()
        .describe("Optional alpha opacity: 0.0 to 1.0 or 0 to 255 (modulates or overrides color alpha)"),
      blend: coerceBool()
        .default(false)
        .describe("If true, alpha-blends with the existing pixel instead of overwriting (useful for translucent effects)"),
      layer: layerHandleSchema,
      frame: coerceInt().optional().describe("Optional target frame index (defaults to active frame)"),
    },
    async ({ x, y, color, alpha, blend, layer, frame }) => {
      const result = await sendCommand("draw_pixel", { x, y, color, alpha, blend, layer, frame });
      if (result.success && result.data) {
        const clipped = Number(result.data.pixels_clipped) > 0 ? ` (⚠️ clipped outside canvas)` : "";
        return {
          content: [
            {
              type: "text" as const,
              text: `✅ Pixel at (${x}, ${y}) set to ${color} on [frame:${result.data.frame}, layer:${result.data.layer}]${clipped}`,
            },
          ],
        };
      }
      return {
        content: [{ type: "text" as const, text: `❌ ${result.error}` }],
      };
    }
  );

  // ── draw_line ───────────────────────────────────────────────────────
  server.tool(
    "draw_line",
    "Draw a straight line from point (x1, y1) to point (x2, y2) using Bresenham's algorithm.",
    {
      x1: coerceInt().describe("Start X coordinate"),
      y1: coerceInt().describe("Start Y coordinate"),
      x2: coerceInt().describe("End X coordinate"),
      y2: coerceInt().describe("End Y coordinate"),
      color: z
        .string()
        .describe("Line color as hex string"),
      alpha: coerceFloat()
        .optional()
        .describe("Optional alpha opacity: 0.0 to 1.0 or 0 to 255 (modulates or overrides color alpha)"),
      blend: coerceBool()
        .default(false)
        .describe("If true, alpha-blends with existing pixels instead of overwriting"),
      pixel_perfect: coerceBool()
        .default(false)
        .describe("If true, removes 2x2 L-corner double pixels for clean 1px pixel-art linework"),
      layer: layerHandleSchema,
      frame: coerceInt().optional().describe("Optional target frame index (defaults to active frame)"),
    },
    async ({ x1, y1, x2, y2, color, alpha, blend, pixel_perfect, layer, frame }) => {
      const result = await sendCommand("draw_line", {
        x1,
        y1,
        x2,
        y2,
        color,
        alpha,
        blend,
        pixel_perfect,
        layer,
        frame,
      });
      if (result.success && result.data) {
        const clippedInfo = Number(result.data.pixels_clipped) > 0 ? ` (${result.data.pixels_clipped} pixels clipped)` : "";
        return {
          content: [
            {
              type: "text" as const,
              text: `✅ Line drawn from (${x1},${y1}) to (${x2},${y2}) [${result.data.pixels_drawn} px drawn${clippedInfo}] on [frame:${result.data.frame}, layer:${result.data.layer}]`,
            },
          ],
        };
      }
      return {
        content: [{ type: "text" as const, text: `❌ ${result.error}` }],
      };
    }
  );

  // ── draw_rect ───────────────────────────────────────────────────────
  server.tool(
    "draw_rect",
    "Draw a rectangle on the specified cel. Can be filled or outline only, with optional rounded or chamfered corners.",
    {
      x: coerceInt().describe("Top-left X coordinate"),
      y: coerceInt().describe("Top-left Y coordinate"),
      width: coerceInt(1).describe("Rectangle width in pixels"),
      height: coerceInt(1).describe("Rectangle height in pixels"),
      color: z
        .string()
        .describe("Rectangle color as hex string"),
      alpha: coerceFloat()
        .optional()
        .describe("Optional alpha opacity: 0.0 to 1.0 or 0 to 255 (modulates or overrides color alpha)"),
      filled: coerceBool()
        .default(true)
        .describe("If true, fill the rectangle; if false, draw outline only"),
      blend: coerceBool()
        .default(false)
        .describe("If true, alpha-blends with existing pixels instead of overwriting"),
      corner_radius: coerceInt(0)
        .default(0)
        .describe("Corner radius in pixels (0 = sharp rectangle; 1+ = rounded or chamfered corners, clamped to min(width/2, height/2))"),
      corner_style: z
        .enum(["round", "chamfer"])
        .default("round")
        .describe("Corner geometry when corner_radius > 0: 'round' (pixel-art circular arc) or 'chamfer' (45° diagonal bevel)"),
      layer: layerHandleSchema,
      frame: coerceInt().optional().describe("Optional target frame index (defaults to active frame)"),
    },
    async ({ x, y, width, height, color, alpha, filled, blend, corner_radius, corner_style, layer, frame }) => {
      const result = await sendCommand("draw_rect", {
        x,
        y,
        width,
        height,
        color,
        alpha,
        filled,
        blend,
        corner_radius,
        corner_style,
        layer,
        frame,
      });
      if (result.success && result.data) {
        const clippedInfo = Number(result.data.pixels_clipped) > 0 ? ` (⚠️ ${result.data.pixels_clipped} px clipped)` : "";
        const cornerInfo = Number(result.data.corner_radius) > 0 ? `, ${result.data.corner_style} r=${result.data.corner_radius}` : "";
        return {
          content: [
            {
              type: "text" as const,
              text: `✅ Rectangle drawn at (${x},${y}) size ${width}×${height} (${filled ? "filled" : "outline"}${cornerInfo}) [${result.data.pixels_drawn} px drawn${clippedInfo}] on [frame:${result.data.frame}, layer:${result.data.layer}]`,
            },
          ],
        };
      }
      return {
        content: [{ type: "text" as const, text: `❌ ${result.error}` }],
      };
    }
  );

  // ── draw_ellipse ────────────────────────────────────────────────────
  server.tool(
    "draw_ellipse",
    "Draw an ellipse (or circle if rx == ry) centered at (cx, cy) with the given radii.",
    {
      cx: coerceInt().describe("Center X coordinate"),
      cy: coerceInt().describe("Center Y coordinate"),
      rx: coerceInt(1).describe("Horizontal radius in pixels"),
      ry: coerceInt(1).describe("Vertical radius in pixels"),
      color: z
        .string()
        .describe("Ellipse color as hex string"),
      alpha: coerceFloat()
        .optional()
        .describe("Optional alpha opacity: 0.0 to 1.0 or 0 to 255 (modulates or overrides color alpha)"),
      filled: coerceBool()
        .default(true)
        .describe("If true, fill the ellipse; if false, draw outline only"),
      blend: coerceBool()
        .default(false)
        .describe("If true, alpha-blends with existing pixels instead of overwriting"),
      layer: layerHandleSchema,
      frame: coerceInt().optional().describe("Optional target frame index (defaults to active frame)"),
    },
    async ({ cx, cy, rx, ry, color, alpha, filled, blend, layer, frame }) => {
      const result = await sendCommand("draw_ellipse", {
        cx,
        cy,
        rx,
        ry,
        color,
        alpha,
        filled,
        blend,
        layer,
        frame,
      });
      if (result.success && result.data) {
        const clippedInfo = Number(result.data.pixels_clipped) > 0 ? ` (⚠️ ${result.data.pixels_clipped} px clipped)` : "";
        return {
          content: [
            {
              type: "text" as const,
              text: `✅ Ellipse drawn at center (${cx},${cy}) radii ${rx}×${ry} [${result.data.pixels_drawn} px drawn${clippedInfo}] on [frame:${result.data.frame}, layer:${result.data.layer}]`,
            },
          ],
        };
      }
      return {
        content: [{ type: "text" as const, text: `❌ ${result.error}` }],
      };
    }
  );

  // ── fill_area ───────────────────────────────────────────────────────
  server.tool(
    "fill_area",
    "Flood-fill a contiguous area starting from the seed pixel at (x, y). Fills all connected pixels of the same color with the new color.",
    {
      x: coerceInt().describe("Seed X coordinate for flood fill"),
      y: coerceInt().describe("Seed Y coordinate for flood fill"),
      color: z
        .string()
        .describe("Fill color as hex string"),
      alpha: coerceFloat()
        .optional()
        .describe("Optional alpha opacity: 0.0 to 1.0 or 0 to 255 (modulates or overrides color alpha)"),
      blend: coerceBool()
        .default(false)
        .describe("If true, alpha-blends with existing pixels instead of overwriting"),
      layer: layerHandleSchema,
      frame: coerceInt().optional().describe("Optional target frame index (defaults to active frame)"),
    },
    async ({ x, y, color, alpha, blend, layer, frame }) => {
      const result = await sendCommand("fill_area", { x, y, color, alpha, blend, layer, frame });
      return {
        content: [
          {
            type: "text" as const,
            text: result.success
              ? `✅ Flood fill from (${x},${y}) — ${result.data?.pixels_filled ?? "?"} pixels filled on [frame:${result.data?.frame}, layer:${result.data?.layer}]`
              : `❌ ${result.error}`,
          },
        ],
      };
    }
  );

  // ── draw_pixels ─────────────────────────────────────────────────────
  server.tool(
    "draw_pixels",
    "Batch draw multiple pixels in a single operation. Much faster than calling draw_pixel repeatedly. All pixels are committed as a single undoable action. Accepts either an array of pixel objects [{x,y,color}, ...] or a flat array [x,y,color,...] via 'data' or 'flat_pixels'.",
    {
      pixels: safeJsonArray(
        z.object({
          x: coerceInt().describe("X coordinate"),
          y: coerceInt().describe("Y coordinate"),
          color: z.string().describe("Pixel color as hex string"),
          alpha: coerceFloat().optional().describe("Optional alpha opacity"),
        }),
        1
      )
        .optional()
        .describe("Array of pixel objects, each with x, y, and color"),
      flat_pixels: fastFlatArraySchema
        .optional()
        .describe("Optional high-throughput flat array [x, y, color, x, y, color, ...] (stride 3)"),
      data: fastFlatArraySchema
        .optional()
        .describe("Alias for flat_pixels: flat array of coordinates and colors [x, y, color, ...]"),
      blend: coerceBool()
        .default(false)
        .describe("If true, alpha-blends with existing pixels instead of overwriting"),
      layer: layerHandleSchema,
      frame: coerceInt().optional().describe("Optional target frame index (defaults to active frame)"),
    },
    async ({ pixels, flat_pixels, data, blend, layer, frame }) => {
      const payload: Record<string, unknown> = { blend, layer, frame };
      const flat = data ?? flat_pixels;
      if (flat && flat.length > 0) {
        payload.flat_pixels = flat;
      } else if (pixels && pixels.length > 0) {
        payload.pixels = pixels;
      } else {
        return { content: [{ type: "text" as const, text: "❌ Either 'pixels', 'flat_pixels', or 'data' must be provided." }] };
      }

      const result = await sendCommand("draw_pixels", payload);
      if (result.success && result.data) {
        const clippedInfo = Number(result.data.skipped ?? result.data.pixels_clipped) > 0 ? ` (${result.data.skipped ?? result.data.pixels_clipped} skipped/clipped)` : "";
        return {
          content: [
            {
              type: "text" as const,
              text: `✅ Batch draw: ${result.data.drawn ?? result.data.pixels_drawn} pixels drawn${clippedInfo} (${result.data.total ?? ""} total) on [frame:${result.data.frame}, layer:${result.data.layer}]`,
            },
          ],
        };
      }
      return {
        content: [{ type: "text" as const, text: `❌ ${result.error}` }],
      };
    }
  );

  // ── draw_pixels_fast ────────────────────────────────────────────────
  server.tool(
    "draw_pixels_fast",
    "High-throughput batch pixel drawing tool for large procedural passes (10x-50x faster than object arrays). Accepts a flat array of numbers and hex strings with zero per-pixel object allocation overhead. RECOMMENDED: Stride 3 [x, y, '#hex', ...] for optimal network and cache speed. Also supports Stride 6: [x, y, r, g, b, a, ...]. Safe batch limit is 300,000 elements (~100k pixels). Note: For object arrays [{x,y,color},...], use 'draw_pixels'.",
    {
      data: fastFlatArraySchema
        .optional()
        .describe("Flat array of coordinates and colors. Recommended Stride 3 format: [x, y, color, ...] or Stride 6 format: [x, y, r, g, b, a, ...]"),
      flat_pixels: fastFlatArraySchema
        .optional()
        .describe("Alias for data: flat array of coordinates and colors"),
      pixels: z.any()
        .optional()
        .describe("Object arrays are not supported in draw_pixels_fast; use 'draw_pixels' instead."),
      blend: coerceBool()
        .default(false)
        .describe("If true, alpha-blends with existing pixels instead of overwriting"),
      layer: layerHandleSchema,
      frame: coerceInt().optional().describe("Optional target frame index (defaults to active frame)"),
    },
    async ({ data, flat_pixels, pixels, blend, layer, frame }) => {
      if (pixels !== undefined) {
        if (Array.isArray(pixels) && pixels.length > 0 && typeof pixels[0] === "object" && pixels[0] !== null) {
          return {
            content: [
              {
                type: "text" as const,
                text: "❌ 'draw_pixels_fast' requires a flat array of numbers and strings (via 'data' or 'flat_pixels'). For object arrays [{x,y,color}, ...], use 'draw_pixels'.",
              },
            ],
          };
        }
      }

      const flat = data ?? flat_pixels ?? (Array.isArray(pixels) ? pixels : undefined);
      if (!flat || flat.length === 0) {
        return { content: [{ type: "text" as const, text: "❌ Missing flat pixel array in 'data' (or 'flat_pixels')." }] };
      }
      if (flat.length > MAX_FLAT_PIXEL_ELEMENTS) {
        return {
          content: [
            {
              type: "text" as const,
              text: `❌ Flat pixel array length (${flat.length}) exceeds maximum safe batch limit (${MAX_FLAT_PIXEL_ELEMENTS} elements).`,
            },
          ],
        };
      }
      const result = await sendCommand("draw_pixels_fast", { data: flat, blend, layer, frame });
      if (result.success && result.data) {
        const clippedInfo = Number(result.data.skipped ?? result.data.pixels_clipped) > 0 ? ` (${result.data.skipped ?? result.data.pixels_clipped} skipped/clipped)` : "";
        return {
          content: [
            {
              type: "text" as const,
              text: `⚡ Fast batch draw: ${result.data.drawn ?? result.data.pixels_drawn} pixels drawn${clippedInfo} on [frame:${result.data.frame}, layer:${result.data.layer}]`,
            },
          ],
        };
      }
      return {
        content: [{ type: "text" as const, text: `❌ ${result.error}` }],
      };
    }
  );

  // ── get_canvas_snapshot ─────────────────────────────────────────────
  server.tool(
    "get_canvas_snapshot",
    "Get a snapshot of the current canvas content. Returns pixel data as a color-indexed grid. Useful for inspecting what's currently drawn before making changes. Keep the region small (e.g. 32x32) for faster response.",
    {
      x: coerceInt()
        .default(0)
        .describe("Top-left X coordinate of the region to snapshot"),
      y: coerceInt()
        .default(0)
        .describe("Top-left Y coordinate of the region to snapshot"),
      width: coerceInt(1, 128)
        .default(32)
        .describe("Width of the snapshot region (max 128)"),
      height: coerceInt(1, 128)
        .default(32)
        .describe("Height of the snapshot region (max 128)"),
      layer: layerHandleSchema.describe("Optional target layer index, ID, or name (defaults to active layer)"),
      frame: coerceInt(0).optional().describe("Optional target frame index (defaults to active frame)"),
    },
    async ({ x, y, width, height, layer, frame }) => {
      const params: Record<string, unknown> = { x, y, width, height };
      if (layer !== undefined) params.layer = layer;
      if (frame !== undefined) params.frame = frame;
      const result = await sendCommand("get_canvas_snapshot", params);
      if (result.success && result.data) {
        const d = result.data;
        const colors = d.colors as string[];
        const grid = d.grid as number[][];
        let text = `Canvas snapshot (${d.x},${d.y}) ${d.width}×${d.height}\n`;
        text += `Colors (${colors.length}): ${colors.map((c, i) => `${i}=${c}`).join(", ")}\n`;
        text += "Grid:\n";
        for (const row of grid) {
          text += row.map((idx) => String(idx).padStart(2)).join(" ") + "\n";
        }
        return {
          content: [{ type: "text" as const, text }],
        };
      }
      return {
        content: [{ type: "text" as const, text: `❌ ${result.error}` }],
      };
    }
  );

  // ── draw_path ───────────────────────────────────────────────────────
  server.tool(
    "draw_path",
    "Draw a continuous multi-segment line through an array of points in order.",
    {
      points: safePointsArray(2).describe("Array of points to connect with lines [{x, y}, ...]"),
      color: z
        .string()
        .describe("Line color as hex string"),
      alpha: coerceFloat()
        .optional()
        .describe("Optional alpha opacity: 0.0 to 1.0 or 0 to 255 (modulates or overrides color alpha)"),
      closed: coerceBool()
        .default(false)
        .describe("If true, connect the last point back to the first"),
      blend: coerceBool()
        .default(false)
        .describe("If true, alpha-blends with existing pixels instead of overwriting"),
      pixel_perfect: coerceBool()
        .default(false)
        .describe("If true, removes 2x2 L-corner double pixels along the path"),
      layer: layerHandleSchema,
      frame: coerceInt().optional().describe("Optional target frame index (defaults to active frame)"),
    },
    async ({ points, color, alpha, closed, blend, pixel_perfect, layer, frame }) => {
      const result = await sendCommand("draw_path", { points, color, alpha, closed, blend, pixel_perfect, layer, frame });
      if (result.success && result.data) {
        const clippedInfo = Number(result.data.pixels_clipped) > 0 ? ` (${result.data.pixels_clipped} px clipped)` : "";
        return {
          content: [
            {
              type: "text" as const,
              text: `✅ Path drawn with ${points.length} points (${closed ? "closed" : "open"}) [${result.data.pixels_drawn} px drawn${clippedInfo}] on [frame:${result.data.frame}, layer:${result.data.layer}]`,
            },
          ],
        };
      }
      return {
        content: [{ type: "text" as const, text: `❌ ${result.error}` }],
      };
    }
  );

  // ── draw_polygon ────────────────────────────────────────────────────
  server.tool(
    "draw_polygon",
    "Draw a polygon from an array of vertices. Can be filled or outline only.",
    {
      points: safePointsArray(3).describe("Array of vertices [{x, y}, ...] (minimum 3)"),
      color: z
        .string()
        .describe("Polygon color as hex string"),
      alpha: coerceFloat()
        .optional()
        .describe("Optional alpha opacity: 0.0 to 1.0 or 0 to 255 (modulates or overrides color alpha)"),
      filled: coerceBool()
        .default(true)
        .describe("If true, fill the polygon; if false, draw outline only"),
      blend: coerceBool()
        .default(false)
        .describe("If true, alpha-blends with existing pixels instead of overwriting"),
      layer: layerHandleSchema,
      frame: coerceInt().optional().describe("Optional target frame index (defaults to active frame)"),
    },
    async ({ points, color, alpha, filled, blend, layer, frame }) => {
      const result = await sendCommand("draw_polygon", { points, color, alpha, filled, blend, layer, frame });
      if (result.success && result.data) {
        const clippedInfo = Number(result.data.pixels_clipped) > 0 ? ` (${result.data.pixels_clipped} px clipped)` : "";
        return {
          content: [
            {
              type: "text" as const,
              text: `✅ Polygon drawn with ${points.length} vertices (${filled ? "filled" : "outline"}) [${result.data.pixels_drawn} px drawn${clippedInfo}] on [frame:${result.data.frame}, layer:${result.data.layer}]`,
            },
          ],
        };
      }
      return {
        content: [{ type: "text" as const, text: `❌ ${result.error}` }],
      };
    }
  );

  // ── draw_curve ──────────────────────────────────────────────────────
  server.tool(
    "draw_curve",
    "Draw a smooth pixel-art quadratic or cubic Bezier curve with pixel-perfect 1px L-corner cleanup enabled by default. Essential for capes, sword slash arcs, tails, banners, and organic contours.",
    {
      x0: coerceFloat().describe("Start point X"),
      y0: coerceFloat().describe("Start point Y"),
      cx1: coerceFloat().describe("First control point X"),
      cy1: coerceFloat().describe("First control point Y"),
      cx2: coerceFloat().optional().describe("Optional second control point X (provide both cx2 & cy2 for a cubic Bezier curve)"),
      cy2: coerceFloat().optional().describe("Optional second control point Y (provide both cx2 & cy2 for a cubic Bezier curve)"),
      x1: coerceFloat().describe("End point X"),
      y1: coerceFloat().describe("End point Y"),
      color: z.string().describe("Curve color as hex string"),
      alpha: coerceFloat().optional().describe("Optional alpha opacity (0.0..1.0 or 0..255)"),
      blend: coerceBool().default(false).describe("If true, alpha-blends over existing pixels"),
      pixel_perfect: coerceBool().default(true).describe("If true (default), removes 2x2 L-corner double pixels for crisp 1px pixel-art curves"),
      layer: layerHandleSchema,
      frame: coerceInt(0).optional().describe("Optional target frame index (defaults to active frame)"),
    },
    async ({ x0, y0, cx1, cy1, cx2, cy2, x1, y1, color, alpha, blend, pixel_perfect, layer, frame }) => {
      const params: Record<string, unknown> = { x0, y0, cx1, cy1, x1, y1, color, blend, pixel_perfect };
      if (cx2 !== undefined) params.cx2 = cx2;
      if (cy2 !== undefined) params.cy2 = cy2;
      if (alpha !== undefined) params.alpha = alpha;
      if (layer !== undefined) params.layer = layer;
      if (frame !== undefined) params.frame = frame;
      const result = await sendCommand("draw_curve", params);
      if (result.success && result.data) {
        return {
          content: [
            {
              type: "text" as const,
              text: `✅ ${result.data.cubic ? "Cubic" : "Quadratic"} Bezier curve drawn [${result.data.pixels_drawn} px, pixel_perfect=${result.data.pixel_perfect}] on [frame:${result.data.frame}, layer:${result.data.layer}]`,
            },
          ],
        };
      }
      return { content: [{ type: "text" as const, text: `❌ ${result.error}` }] };
    }
  );

  // ── draw_9slice ─────────────────────────────────────────────────────
  server.tool(
    "draw_9slice",
    "Draw a crisp pixel-art beveled 9-slice UI panel, dialogue box, inventory slot, or button natively inside Pixelorama (outer border, top-left highlight bevel, bottom-right shadow bevel, optional inner border, recessed mode, square/chamfer/round corners).",
    {
      x: coerceInt().describe("Top-left X coordinate"),
      y: coerceInt().describe("Top-left Y coordinate"),
      width: coerceInt(3).describe("Panel width in pixels (minimum 3)"),
      height: coerceInt(3).describe("Panel height in pixels (minimum 3)"),
      border_color: z.string().default("#1a1c2c").describe("Outer 1px border hex color"),
      fill_color: z.string().default("#3b445e").describe("Interior fill hex color"),
      highlight_color: z.string().optional().describe("Top-left bevel highlight hex color (auto-lightened from fill_color if omitted)"),
      shadow_color: z.string().optional().describe("Bottom-right bevel shadow hex color (auto-darkened from fill_color if omitted)"),
      inner_border_color: z.string().optional().describe("Optional inner accent border hex color"),
      corner_style: z.enum(["square", "chamfer", "round"]).default("chamfer").describe("Corner geometry: 'square', 'chamfer' (default), or 'round'"),
      corner_radius: coerceInt(0, 16).optional().describe("Corner cut/radius in pixels (default: 1 for chamfer/round, 0 for square)"),
      bevel_width: coerceInt(0, 4).default(1).describe("Inner bevel thickness in pixels (0..4, default: 1)"),
      recessed: coerceBool().default(false).describe("If true, swaps highlight/shadow bevels for an inset/pressed slot or button look"),
      blend: coerceBool().default(false).describe("If true, alpha-blends over existing pixels"),
      layer: layerHandleSchema,
      frame: coerceInt(0).optional().describe("Optional target frame index (defaults to active frame)"),
    },
    async ({
      x,
      y,
      width,
      height,
      border_color,
      fill_color,
      highlight_color,
      shadow_color,
      inner_border_color,
      corner_style,
      corner_radius,
      bevel_width,
      recessed,
      blend,
      layer,
      frame,
    }) => {
      const params: Record<string, unknown> = {
        x,
        y,
        width,
        height,
        border_color,
        fill_color,
        corner_style,
        bevel_width,
        recessed,
        blend,
      };
      if (highlight_color !== undefined) params.highlight_color = highlight_color;
      if (shadow_color !== undefined) params.shadow_color = shadow_color;
      if (inner_border_color !== undefined) params.inner_border_color = inner_border_color;
      if (corner_radius !== undefined) params.corner_radius = corner_radius;
      if (layer !== undefined) params.layer = layer;
      if (frame !== undefined) params.frame = frame;
      const result = await sendCommand("draw_9slice", params);
      if (result.success && result.data) {
        return {
          content: [
            {
              type: "text" as const,
              text: `✅ 9-Slice UI frame drawn at (${x},${y}) ${width}×${height} (${corner_style}, bevel=${bevel_width}px${recessed ? ", recessed" : ""}, ${result.data.pixels_drawn} px) on [frame:${result.data.frame}, layer:${result.data.layer}]`,
            },
          ],
        };
      }
      return { content: [{ type: "text" as const, text: `❌ ${result.error}` }] };
    }
  );
}
