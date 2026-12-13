/**
 * Tilemap & Tileset Creation Tools
 *
 * Tools for structuring, drawing, and exporting 2D tilemaps and tilesets (16x16, 32x32, etc.)
 * for platforms, top-down RPGs, and dungeons.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import * as fs from "fs";
import * as path from "path";
import { sendCommand } from "../bridge/pixelorama_client.js";
import { coerceInt, coerceBool, layerHandleSchema } from "../utils/schema_helpers.js";
import { resolveSafeOutputFile } from "../utils/path_guard.js";

export function registerTilemapTools(server: McpServer): void {
  server.tool(
    "create_tileset_canvas",
    "Create a new canvas partitioned into a grid for drawing tilesets (e.g. 4x4 grid of 16x16 tiles = 64x64 canvas).",
    {
      tile_size: coerceInt(8, 128)
        .default(16)
        .describe("Size of individual tiles in pixels (e.g. 16 or 32)"),
      columns: coerceInt(1, 64)
        .default(4)
        .describe("Number of tile columns in the tileset grid"),
      rows: coerceInt(1, 64)
        .default(4)
        .describe("Number of tile rows in the tileset grid"),
      name: z
        .string()
        .default("Tileset")
        .describe("Name for the tileset project"),
    },
    async ({ tile_size, columns, rows, name }) => {
      const width = tile_size * columns;
      const height = tile_size * rows;

      const result = await sendCommand("create_canvas", {
        width,
        height,
        name,
        fill_color: "",
      });

      if (!result.success) {
        return { content: [{ type: "text" as const, text: `❌ Failed to create tileset canvas: ${result.error}` }] };
      }

      await sendCommand("fit_viewport", {});

      const tileList: string[] = [];
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < columns; c++) {
          const index = r * columns + c;
          const x = c * tile_size;
          const y = r * tile_size;
          tileList.push(`  - Tile [${index}] (col:${c}, row:${r}) -> Rect: (${x}, ${y}) to (${x + tile_size - 1}, ${y + tile_size - 1})`);
        }
      }

      const text = `✅ Tileset canvas created: "${name}" (${width}×${height} pixels)\n` +
        `- Tile size: ${tile_size}×${tile_size} px\n` +
        `- Grid: ${columns} columns × ${rows} rows (${columns * rows} total tiles)\n` +
        `Tile Map Locations:\n${tileList.slice(0, 16).join("\n")}${tileList.length > 16 ? "\n  ... and more" : ""}\n\n` +
        `Ready to draw! Use \`draw_pixels\` or shapes to fill each tile region.`;

      return { content: [{ type: "text" as const, text }] };
    }
  );

  server.tool(
    "export_tileset",
    "Export the active canvas as a tileset PNG image with optional anti-bleed edge extrusion, empty-tile skipping, collision layer scanning, and JSON metadata.",
    {
      export_path: z.string().describe("Absolute file path for the tileset PNG (e.g. '/path/to/dungeon_tiles.png')"),
      tile_size: coerceInt(8, 128).default(16).describe("Tile width/height in pixels"),
      tile_height: coerceInt(8, 128).optional().describe("Optional distinct tile height (defaults to tile_size)"),
      extrude_margin: coerceInt(0, 2).default(0).describe("Anti-bleed edge extrusion margin per tile (0..2 px)"),
      skip_empty: coerceBool().default(true).describe("Skip fully transparent grid cells in JSON metadata (default: true)"),
      collision_layer: layerHandleSchema.optional().describe("Optional collision mask layer to scan per-tile collision rects"),
      generate_metadata: coerceBool().default(true).describe("If true, generates a .json metadata file alongside the PNG"),
    },
    async ({ export_path, tile_size, tile_height, extrude_margin, skip_empty, collision_layer, generate_metadata }) => {
      let safeExportPath: string;
      try {
        safeExportPath = resolveSafeOutputFile(export_path, [".png"], "export_path");
      } catch (err) {
        return { content: [{ type: "text" as const, text: `❌ ${err instanceof Error ? err.message : String(err)}` }] };
      }

      const infoRes = await sendCommand("get_canvas_info", {});
      if (!infoRes.success || !infoRes.data) {
        return { content: [{ type: "text" as const, text: `❌ No active canvas: ${infoRes.error}` }] };
      }

      const targetDir = path.dirname(safeExportPath);
      if (!fs.existsSync(targetDir)) {
        fs.mkdirSync(targetDir, { recursive: true });
      }

      const tileH = tile_height ?? tile_size;
      const sheetParams: Record<string, unknown> = {
        png_path: safeExportPath,
        tile_width: tile_size,
        tile_height: tileH,
        extrude_margin,
        skip_empty,
      };
      if (collision_layer !== undefined) sheetParams.collision_layer = collision_layer;

      const exportRes = await sendCommand("export_tileset_sheet", sheetParams);
      if (!exportRes.success || !exportRes.data) {
        return { content: [{ type: "text" as const, text: `❌ Failed to export tileset image: ${exportRes.error}` }] };
      }

      const ed = exportRes.data;
      const tilesList = (ed.tiles as Array<{
        col: number;
        row: number;
        x: number;
        y: number;
        collision_rect: { x: number; y: number; w: number; h: number } | null;
      }>) ?? [];

      let metadataFile = "";
      if (generate_metadata) {
        const metadata = {
          tileset_name: infoRes.data.name,
          image: path.basename(safeExportPath),
          image_width: ed.width,
          image_height: ed.height,
          tile_width: tile_size,
          tile_height: tileH,
          extrude_margin,
          margins: ed.margins,
          separation: ed.separation,
          columns: ed.columns,
          rows: ed.rows,
          total_tiles: tilesList.length,
          tiles: tilesList.map((t, idx) => ({
            id: idx,
            x: t.x,
            y: t.y,
            col: t.col,
            row: t.row,
            ...(t.collision_rect ? { collision_rect: t.collision_rect } : {}),
          })),
        };

        const parsed = path.parse(safeExportPath);
        let jsonPath: string;
        try {
          jsonPath = resolveSafeOutputFile(path.join(parsed.dir, `${parsed.name}.json`), [".json"], "metadata_path");
        } catch (err) {
          return { content: [{ type: "text" as const, text: `❌ ${err instanceof Error ? err.message : String(err)}` }] };
        }
        fs.writeFileSync(jsonPath, JSON.stringify(metadata, null, 2), "utf-8");
        metadataFile = jsonPath;
      }

      const text =
        `✅ Tileset exported successfully!\n` +
        `- Image: ${safeExportPath} (${ed.width}×${ed.height} px${extrude_margin > 0 ? `, extruded ${extrude_margin}px` : ""})\n` +
        `- Tiles: ${tilesList.length} tile(s) (${ed.columns}×${ed.rows} grid of ${tile_size}×${tileH} px)` +
        (metadataFile ? `\n- Metadata: ${metadataFile}` : "");

      return { content: [{ type: "text" as const, text }] };
    }
  );
}
