/**
 * Direct Godot 4 Resource Exporters
 *
 * Automatically exports pixel art assets and generates native Godot 4 resources:
 * - SpriteFrames (.tres) with a single combined AtlasTexture spritesheet PNG (default)
 *   or optional individual frame PNGs, honoring all animation tags, real per-frame
 *   durations, project FPS, and auto-resolved res:// paths.
 * - TileSet (.tres) with TileSetAtlasSource, anti-bleed tile extrusion, empty-tile
 *   skipping, optional physics collision polygons, and auto-resolved res:// paths.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import * as fs from "fs";
import * as path from "path";
import { sendCommand } from "../bridge/pixelorama_client.js";
import {
  coerceInt,
  coerceFloat,
  coerceBool,
  safeJsonArray,
  layerHandleSchema,
} from "../utils/schema_helpers.js";
import { resolveSafeDirectory, resolveSafeOutputFile, sanitizeAssetName } from "../utils/path_guard.js";

/**
 * Walk ancestor directories looking for `project.godot` so generated Godot 4 .tres
 * resources reference valid `res://...` paths instead of broken bare filenames.
 */
function resolveGodotResPath(absFilePath: string): { resPath: string; projectRoot: string | null } {
  const resolved = path.resolve(absFilePath);
  let dir = path.dirname(resolved);
  for (let depth = 0; depth < 24; depth++) {
    if (fs.existsSync(path.join(dir, "project.godot"))) {
      const rel = path.relative(dir, resolved).split(path.sep).join("/").replace(/["\\\r\n]/g, "_");
      return { resPath: `res://${rel}`, projectRoot: dir };
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return { resPath: path.basename(resolved).replace(/["\\\r\n]/g, "_"), projectRoot: null };
}

function sanitizeIdPart(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_]/g, "_");
  return cleaned.length > 0 ? cleaned : "anim";
}

export function registerGodotExportTools(server: McpServer): void {
  // ── export_godot_spriteframes ───────────────────────────────────────────
  server.tool(
    "export_godot_spriteframes",
    "Export animations to a Godot 4 project and generate a native SpriteFrames (.tres) resource ready for AnimatedSprite2D. Default mode='atlas' packs all frames side-by-side into ONE combined spritesheet PNG (<sprite_name>.png, grouped cleanly by row per animation tag when tags exist, or left-to-right strip/grid otherwise) and references them via Godot 4 AtlasTexture sub-resources with real per-frame durations, project FPS, and auto-resolved res:// paths.",
    {
      target_dir: z
        .string()
        .describe("Target folder in the Godot project (e.g. '/home/user/my_game/assets/characters/')"),
      sprite_name: z
        .string()
        .describe("Base name for the combined spritesheet PNG and .tres resource (e.g. 'knight' or 'slime')"),
      mode: z
        .enum(["atlas", "frames"])
        .default("atlas")
        .describe("Export mode: 'atlas' (default — ONE combined spritesheet PNG + AtlasTexture sub-resources) or 'frames' (legacy individual per-frame PNGs)"),
      layout: z
        .enum(["by_tag_rows", "strip", "grid"])
        .default("by_tag_rows")
        .describe("Atlas packing layout when mode='atlas': 'by_tag_rows' (default — 1 row per animation tag when multiple tags exist), 'strip' (single horizontal row), or 'grid'"),
      columns: coerceInt(1, 256)
        .optional()
        .describe("Optional column count when layout='grid'"),
      padding: coerceInt(0, 16)
        .default(0)
        .describe("Transparent pixel spacing between frames in the combined spritesheet PNG (default: 0)"),
      extrude: coerceInt(0, 2)
        .default(0)
        .describe("Anti-bleed edge extrusion margin around each frame in atlas mode (0..2 px, default: 0)"),
      scale: coerceInt(1, 32)
        .default(1)
        .describe("Nearest-neighbor integer upscale multiplier (1..32, default: 1)"),
      export_all_tags: coerceBool()
        .default(true)
        .describe("When true (default) and animation tags exist, exports every animation tag into the SpriteFrames resource"),
      tag: z
        .string()
        .optional()
        .describe("Optional single animation tag name to export exclusively"),
      animation_name: z
        .string()
        .default("default")
        .describe("Fallback animation track name when no animation tags are defined (default: 'default')"),
      fps: coerceFloat(0.1)
        .optional()
        .describe("Override playback FPS (defaults to the Pixelorama project's FPS)"),
      loop: coerceBool()
        .default(true)
        .describe("Default loop setting for animations (overridden by loop_tags / one_shot_tags)"),
      loop_tags: safeJsonArray(z.string())
        .optional()
        .describe("Optional list of animation tag names that should loop=true"),
      one_shot_tags: safeJsonArray(z.string())
        .optional()
        .describe("Optional list of animation tag names that should loop=false (e.g. ['attack', 'hurt', 'death'])"),
    },
    async ({
      target_dir,
      sprite_name,
      mode = "atlas",
      layout = "by_tag_rows",
      columns,
      padding = 0,
      extrude = 0,
      scale = 1,
      export_all_tags = true,
      tag,
      animation_name = "default",
      fps,
      loop = true,
      loop_tags,
      one_shot_tags,
    }) => {
      let safeTargetDir: string;
      let safeSpriteName: string;
      let safeAnimationName: string;
      try {
        safeTargetDir = resolveSafeDirectory(target_dir, "target_dir");
        safeSpriteName = sanitizeAssetName(sprite_name, "sprite_name");
        safeAnimationName = sanitizeAssetName(animation_name, "animation_name");
      } catch (err) {
        return { content: [{ type: "text" as const, text: `❌ ${err instanceof Error ? err.message : String(err)}` }] };
      }

      if (!fs.existsSync(safeTargetDir)) {
        fs.mkdirSync(safeTargetDir, { recursive: true });
      }

      const loopSet = new Set((loop_tags ?? []).map((s) => s.toLowerCase()));
      const oneShotSet = new Set((one_shot_tags ?? []).map((s) => s.toLowerCase()));
      const shouldLoop = (animName: string): boolean => {
        const key = animName.toLowerCase();
        if (oneShotSet.has(key)) return false;
        if (loopSet.has(key)) return true;
        return loop;
      };

      // ── MODE: ATLAS (Single combined spritesheet PNG + AtlasTexture .tres) ──
      if (mode === "atlas") {
        let pngPath: string;
        let tresPath: string;
        try {
          pngPath = resolveSafeOutputFile(path.join(safeTargetDir, `${safeSpriteName}.png`), [".png"], "png_path");
          tresPath = resolveSafeOutputFile(path.join(safeTargetDir, `${safeSpriteName}.tres`), [".tres"], "tres_path");
        } catch (err) {
          return { content: [{ type: "text" as const, text: `❌ ${err instanceof Error ? err.message : String(err)}` }] };
        }
        const atlasParams: Record<string, unknown> = {
          png_path: pngPath,
          layout,
          padding,
          extrude,
          scale,
          export_all_tags,
          animation_name: safeAnimationName,
        };
        if (columns !== undefined) atlasParams.columns = columns;
        if (tag !== undefined && tag.trim() !== "") atlasParams.tag = tag.trim();

        const atlasRes = await sendCommand("export_godot_spriteframes_atlas", atlasParams);
        if (!atlasRes.success || !atlasRes.data) {
          return {
            content: [
              {
                type: "text" as const,
                text: `❌ Failed to export combined SpriteFrames spritesheet: ${atlasRes.error}`,
              },
            ],
          };
        }

        const d = atlasRes.data;
        const animations = d.animations as Array<{
          name: string;
          frames: Array<{
            frame_index: number;
            seq_index: number;
            x: number;
            y: number;
            w: number;
            h: number;
            duration: number;
          }>;
        }>;
        const effectiveFps = fps ?? Number(d.fps ?? 8);
        const { resPath, projectRoot } = resolveGodotResPath(pngPath);

        const subResources: string[] = [];
        const rectToSubId = new Map<string, string>();
        const animBlocks: string[] = [];
        const usedAnimNames = new Set<string>();

        for (let ai = 0; ai < animations.length; ai++) {
          const anim = animations[ai];
          let cleanName = anim.name.replace(/["\\\r\n]/g, "_");
          if (usedAnimNames.has(cleanName)) {
            let sfx = 2;
            while (usedAnimNames.has(`${cleanName}_${sfx}`)) sfx++;
            cleanName = `${cleanName}_${sfx}`;
          }
          usedAnimNames.add(cleanName);
          const idBase = sanitizeIdPart(cleanName);
          const frameEntries: string[] = [];

          for (let fi = 0; fi < anim.frames.length; fi++) {
            const fr = anim.frames[fi];
            const rectKey = `${fr.x},${fr.y},${fr.w},${fr.h}`;
            let subId = rectToSubId.get(rectKey);
            if (!subId) {
              subId = `AtlasTexture_${idBase}_${ai}_${fi}`;
              rectToSubId.set(rectKey, subId);
              subResources.push(
                `[sub_resource type="AtlasTexture" id="${subId}"]\n` +
                  `atlas = ExtResource("1_sheet")\n` +
                  `region = Rect2(${fr.x}, ${fr.y}, ${fr.w}, ${fr.h})\n`
              );
            }
            const dur = Number.isFinite(fr.duration) && fr.duration > 0 ? fr.duration : 1.0;
            frameEntries.push(
              `{\n"duration": ${dur.toFixed(2)},\n"texture": SubResource("${subId}")\n}`
            );
          }

          animBlocks.push(
            `{\n` +
              `"frames": [${frameEntries.join(", ")}],\n` +
              `"loop": ${shouldLoop(cleanName)},\n` +
              `"name": &"${cleanName}",\n` +
              `"speed": ${effectiveFps.toFixed(1)}\n` +
              `}`
          );
        }

        const loadSteps = 2 + subResources.length;
        const tresContent =
          `[gd_resource type="SpriteFrames" load_steps=${loadSteps} format=3]\n\n` +
          `[ext_resource type="Texture2D" path="${resPath}" id="1_sheet"]\n\n` +
          subResources.join("\n") +
          `\n[resource]\n` +
          `animations = [${animBlocks.join(", ")}]\n`;

        fs.writeFileSync(tresPath, tresContent, "utf-8");

        const animSummary = animations
          .map((a) => `"${a.name}" (${a.frames.length}f, ${shouldLoop(a.name) ? "loop" : "one-shot"})`)
          .join(", ");

        const text =
          `✅ Godot 4 SpriteFrames (Combined Atlas) exported successfully!\n` +
          `- Spritesheet PNG: ${pngPath} (${d.sheet_width}×${d.sheet_height} px, ${d.columns}×${d.rows} grid, frame=${d.frame_width}×${d.frame_height} px, layout=${d.layout}${extrude > 0 ? `, extrude=${extrude}px` : ""})\n` +
          `- Godot Resource: ${tresPath}\n` +
          `- Texture Path: \`${resPath}\`${projectRoot ? ` (auto-resolved from project.godot)` : " (relative — place inside Godot project for res://)"}\n` +
          `- Animations (${animations.length} at ${effectiveFps} FPS): ${animSummary}\n\n` +
          `🎮 In Godot: Drag \`${path.basename(tresPath)}\` onto an AnimatedSprite2D's 'Sprite Frames' property!`;

        return { content: [{ type: "text" as const, text }] };
      }

      // ── MODE: FRAMES (Legacy individual PNGs per frame) ──
      const framesRes = await sendCommand("get_frames", {});
      if (!framesRes.success || !framesRes.data) {
        return {
          content: [{ type: "text" as const, text: `❌ Failed to query animation frames: ${framesRes.error}` }],
        };
      }

      const framesMeta = (framesRes.data.frames as Array<{ index: number; duration: number }>) ?? [];
      const totalFrames = (framesRes.data.total_frames as number) || framesMeta.length || 1;
      const fpsRes = await sendCommand("get_fps", {});
      const effectiveFps = fps ?? Number(fpsRes.data?.fps ?? 8);

      const trimmedTag = tag !== undefined && tag.trim() !== "" ? tag.trim() : undefined;
      let effectiveAnimName = safeAnimationName;
      let tresPath: string;
      try {
        if (trimmedTag) {
          effectiveAnimName = sanitizeAssetName(trimmedTag, "tag");
        }
        tresPath = resolveSafeOutputFile(
          path.join(safeTargetDir, `${safeSpriteName}_${effectiveAnimName}_frames.tres`),
          [".tres"],
          "tres_path"
        );
      } catch (err) {
        return { content: [{ type: "text" as const, text: `❌ ${err instanceof Error ? err.message : String(err)}` }] };
      }

      const exportAnimParams: Record<string, unknown> = {
        path: safeTargetDir,
        prefix: `${safeSpriteName}_${effectiveAnimName}`,
        mode: "frames",
        scale,
      };
      if (trimmedTag) {
        exportAnimParams.tag = trimmedTag;
      } else {
        exportAnimParams.start_frame = 0;
        exportAnimParams.end_frame = totalFrames - 1;
      }

      const exportRes = await sendCommand("export_animation", exportAnimParams);

      if (!exportRes.success || !exportRes.data) {
        return { content: [{ type: "text" as const, text: `❌ Failed to export frame PNGs: ${exportRes.error}` }] };
      }

      const filePaths = exportRes.data.files as string[];
      const startF = Number(exportRes.data.start_frame ?? 0);
      let extResources = "";
      let frameEntries = "";

      filePaths.forEach((fp, i) => {
        const id = `${i + 1}_tex`;
        const { resPath } = resolveGodotResPath(fp);
        const dur = Number(framesMeta[startF + i]?.duration ?? 1.0);
        extResources += `[ext_resource type="Texture2D" path="${resPath}" id="${id}"]\n`;
        frameEntries += `{\n"duration": ${dur.toFixed(2)},\n"texture": ExtResource("${id}")\n}${i < filePaths.length - 1 ? "," : ""}\n`;
      });

      const tresContent = `[gd_resource type="SpriteFrames" load_steps=${filePaths.length + 1} format=3]

${extResources}
[resource]
animations = [{
"frames": [
${frameEntries}],
"loop": ${shouldLoop(effectiveAnimName)},
"name": &"${effectiveAnimName}",
"speed": ${effectiveFps.toFixed(1)}
}]
`;

      fs.writeFileSync(tresPath, tresContent, "utf-8");

      const text =
        `✅ Godot 4 SpriteFrames (Individual Frames) exported successfully!\n` +
        `- Destination folder: ${safeTargetDir}\n` +
        `- Frames exported: ${filePaths.length} PNGs\n` +
        `- Godot Resource: ${tresPath}\n` +
        `- Animation: "${effectiveAnimName}" (${effectiveFps} FPS, ${shouldLoop(effectiveAnimName) ? "looping" : "one-shot"})`;

      return { content: [{ type: "text" as const, text }] };
    }
  );

  // ── export_godot_tileset ────────────────────────────────────────────────
  server.tool(
    "export_godot_tileset",
    "Export a tileset PNG and native Godot 4 TileSet (.tres) resource configured with TileSetAtlasSource. Supports anti-bleed edge extrusion (extrude_margin 0..2), skipping empty tiles (skip_empty), scanning a hidden collision mask layer into physics_layer_0 polygons, and auto-resolved res:// paths.",
    {
      target_dir: z
        .string()
        .describe("Target folder in the Godot project (e.g. '/home/user/my_game/assets/tilesets/')"),
      tileset_name: z
        .string()
        .describe("Base name for the tileset (e.g. 'dungeon_tiles' or 'overworld')"),
      tile_size: coerceInt(8, 128)
        .default(16)
        .describe("Tile width and height in pixels (default: 16)"),
      tile_height: coerceInt(8, 128)
        .optional()
        .describe("Optional distinct tile height if tiles are non-square (defaults to tile_size)"),
      extrude_margin: coerceInt(0, 2)
        .default(0)
        .describe("Extrude each tile's 1px outer border into a 0..2 px anti-bleed margin ring & write Godot margins/separation (recommended: 1 for camera zoom/subpixel movement)"),
      skip_empty: coerceBool()
        .default(true)
        .describe("Skip fully transparent grid cells instead of registering empty tiles (default: true)"),
      collision_layer: layerHandleSchema
        .optional()
        .describe("Optional collision mask layer (can be hidden, e.g. 'collision') whose opaque bounds per tile become physics_layer_0 polygons"),
      frame: coerceInt(0)
        .optional()
        .describe("Frame index to export (defaults to active frame)"),
    },
    async ({
      target_dir,
      tileset_name,
      tile_size = 16,
      tile_height,
      extrude_margin = 0,
      skip_empty = true,
      collision_layer,
      frame,
    }) => {
      let safeTargetDir: string;
      let safeTilesetName: string;
      let pngPath: string;
      let tresPath: string;
      try {
        safeTargetDir = resolveSafeDirectory(target_dir, "target_dir");
        safeTilesetName = sanitizeAssetName(tileset_name, "tileset_name");
        pngPath = resolveSafeOutputFile(path.join(safeTargetDir, `${safeTilesetName}.png`), [".png"], "png_path");
        tresPath = resolveSafeOutputFile(path.join(safeTargetDir, `${safeTilesetName}.tres`), [".tres"], "tres_path");
      } catch (err) {
        return { content: [{ type: "text" as const, text: `❌ ${err instanceof Error ? err.message : String(err)}` }] };
      }

      if (!fs.existsSync(safeTargetDir)) {
        fs.mkdirSync(safeTargetDir, { recursive: true });
      }

      const tileH = tile_height ?? tile_size;
      const sheetParams: Record<string, unknown> = {
        png_path: pngPath,
        tile_width: tile_size,
        tile_height: tileH,
        extrude_margin,
        skip_empty,
      };
      if (collision_layer !== undefined) sheetParams.collision_layer = collision_layer;
      if (frame !== undefined) sheetParams.frame = frame;

      const exportRes = await sendCommand("export_tileset_sheet", sheetParams);
      if (!exportRes.success || !exportRes.data) {
        return { content: [{ type: "text" as const, text: `❌ Failed to export tileset PNG: ${exportRes.error}` }] };
      }

      const d = exportRes.data;
      const tiles = (d.tiles as Array<{
        col: number;
        row: number;
        collision_rect: { x: number; y: number; w: number; h: number } | null;
      }>) ?? [];
      const { resPath, projectRoot } = resolveGodotResPath(pngPath);

      let hasAnyCollision = false;
      let tileEntries = "";
      for (const t of tiles) {
        tileEntries += `${t.col}:${t.row}/0 = 0\n`;
        if (t.collision_rect) {
          hasAnyCollision = true;
          const cr = t.collision_rect;
          // Godot 4 tile physics polygons are centered on the tile origin ([-w/2..+w/2], [-h/2..+h/2])
          const x0 = cr.x - tile_size / 2;
          const y0 = cr.y - tileH / 2;
          const x1 = cr.x + cr.w - tile_size / 2;
          const y1 = cr.y + cr.h - tileH / 2;
          tileEntries += `${t.col}:${t.row}/0/physics_layer_0/polygon_0/points = PackedVector2Array(${x0}, ${y0}, ${x1}, ${y0}, ${x1}, ${y1}, ${x0}, ${y1})\n`;
        }
      }

      const marginsLine =
        Number(d.margins) > 0 ? `margins = Vector2i(${d.margins}, ${d.margins})\n` : "";
      const sepLine =
        Number(d.separation) > 0 ? `separation = Vector2i(${d.separation}, ${d.separation})\n` : "";
      const physicsLine = hasAnyCollision ? `physics_layer_0/collision_layer = 1\n` : "";

      const tresContent =
        `[gd_resource type="TileSet" load_steps=3 format=3]\n\n` +
        `[ext_resource type="Texture2D" path="${resPath}" id="1_tex"]\n\n` +
        `[sub_resource type="TileSetAtlasSource" id="TileSetAtlasSource_1"]\n` +
        `texture = ExtResource("1_tex")\n` +
        marginsLine +
        sepLine +
        `texture_region_size = Vector2i(${tile_size}, ${tileH})\n` +
        tileEntries +
        `\n[resource]\n` +
        `tile_size = Vector2i(${tile_size}, ${tileH})\n` +
        physicsLine +
        `sources/0 = SubResource("TileSetAtlasSource_1")\n`;

      fs.writeFileSync(tresPath, tresContent, "utf-8");

      const tileKind = skip_empty ? "non-empty/collider tile(s)" : "tile(s)";
      const text =
        `✅ Godot 4 TileSet exported successfully!\n` +
        `- Texture: ${pngPath} (${d.width}×${d.height} px${extrude_margin > 0 ? `, extruded ${extrude_margin}px` : ""})\n` +
        `- Texture Path: \`${resPath}\`${projectRoot ? " (auto-resolved from project.godot)" : ""}\n` +
        `- Godot Resource: ${tresPath}\n` +
        `- Tiles Registered: ${tiles.length} ${tileKind} (${tile_size}×${tileH} px${hasAnyCollision ? ", physics_layer_0 polygons generated" : ""})`;

      return { content: [{ type: "text" as const, text }] };
    }
  );
}
