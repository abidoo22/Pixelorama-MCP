/**
 * AI Helper Tools — Milestone 4
 *
 * High-level tools that help an AI understand the canvas state,
 * pick palettes intelligently, and plan sprite generation.
 * These are pure TypeScript — they call existing bridge tools
 * internally and return rich structured text for the AI to act on.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { sendCommand } from "../bridge/pixelorama_client.js";
import { coerceInt, coerceFloat, coerceBool, safeJsonArray, layerHandleSchema, frameRangeFields } from "../utils/schema_helpers.js";

// ── Built-in pixel-art palettes ────────────────────────────────────────────
const BUILTIN_PALETTES: Record<string, { name: string; description: string; colors: Array<{ role: string; hex: string }> }> = {
  nes: {
    name: "NES",
    description: "Classic Nintendo Entertainment System 54-color palette, limited subset",
    colors: [
      { role: "background",  hex: "#000000" },
      { role: "sky",         hex: "#6060ff" },
      { role: "primary",     hex: "#d82800" },
      { role: "secondary",   hex: "#fc9838" },
      { role: "highlight",   hex: "#f8f8f8" },
      { role: "shadow",      hex: "#503000" },
      { role: "ground",      hex: "#009038" },
      { role: "accent",      hex: "#fce038" },
    ],
  },
  gameboy: {
    name: "Game Boy",
    description: "Original 4-color greenish monochrome",
    colors: [
      { role: "darkest",   hex: "#0f380f" },
      { role: "dark",      hex: "#306230" },
      { role: "light",     hex: "#8bac0f" },
      { role: "lightest",  hex: "#9bbc0f" },
    ],
  },
  pico8: {
    name: "PICO-8",
    description: "16-color fantasy console palette used in indie pixel art",
    colors: [
      { role: "black",      hex: "#000000" },
      { role: "dark-blue",  hex: "#1d2b53" },
      { role: "dark-purple",hex: "#7e2553" },
      { role: "dark-green", hex: "#008751" },
      { role: "brown",      hex: "#ab5236" },
      { role: "dark-grey",  hex: "#5f574f" },
      { role: "light-grey", hex: "#c2c3c7" },
      { role: "white",      hex: "#fff1e8" },
      { role: "red",        hex: "#ff004d" },
      { role: "orange",     hex: "#ffa300" },
      { role: "yellow",     hex: "#ffec27" },
      { role: "green",      hex: "#00e436" },
      { role: "blue",       hex: "#29adff" },
      { role: "lavender",   hex: "#83769c" },
      { role: "pink",       hex: "#ff77a8" },
      { role: "peach",      hex: "#ffccaa" },
    ],
  },
  cga: {
    name: "CGA Mode 4",
    description: "IBM CGA 4-color palette (magenta mode)",
    colors: [
      { role: "black",   hex: "#000000" },
      { role: "cyan",    hex: "#55ffff" },
      { role: "magenta", hex: "#ff55ff" },
      { role: "white",   hex: "#ffffff" },
    ],
  },
  endesga32: {
    name: "ENDESGA 32",
    description: "Popular indie game 32-color palette with warm earthy and cool shadow ramps",
    colors: [
      { role: "rust-red",     hex: "#be4a2f" },
      { role: "terracotta",   hex: "#d77643" },
      { role: "cream-skin",   hex: "#ead4aa" },
      { role: "peach-skin",   hex: "#e4a672" },
      { role: "sienna",       hex: "#b86f50" },
      { role: "umber",        hex: "#733e39" },
      { role: "dark-umber",   hex: "#3e2731" },
      { role: "night-indigo", hex: "#1e1d39" },
      { role: "dark-violet",  hex: "#402751" },
      { role: "plum",         hex: "#7a367b" },
      { role: "magenta",      hex: "#a23e8c" },
      { role: "rose",         hex: "#c65197" },
      { role: "blush-pink",   hex: "#df84a5" },
      { role: "mint-pale",    hex: "#b8fdbd" },
      { role: "aqua-mint",    hex: "#5be8c4" },
      { role: "emerald",      hex: "#1ebc73" },
      { role: "leaf-green",   hex: "#91db69" },
      { role: "lemon-glow",   hex: "#fbff86" },
      { role: "sun-yellow",   hex: "#f2d648" },
      { role: "gold",         hex: "#e6a117" },
      { role: "amber-orange", hex: "#e07000" },
      { role: "crimson-rust", hex: "#b84200" },
      { role: "chestnut",     hex: "#693a00" },
      { role: "ochre",        hex: "#cca133" },
      { role: "sand",         hex: "#e8d282" },
      { role: "warm-white",   hex: "#f2f2e3" },
      { role: "sky-pale",     hex: "#9dc0d4" },
      { role: "slate-blue",   hex: "#4d78a4" },
      { role: "steel-blue",   hex: "#245d84" },
      { role: "deep-blue",    hex: "#0e3568" },
      { role: "midnight",     hex: "#1e1342" },
      { role: "true-black",   hex: "#000000" },
    ],
  },
  // Mood-based palettes
  forest: {
    name: "Forest",
    description: "Natural forest tones — greens, browns, soft light",
    colors: [
      { role: "deep-shadow",  hex: "#1a2e1a" },
      { role: "dark-bark",    hex: "#3b2507" },
      { role: "bark",         hex: "#6b4423" },
      { role: "moss",         hex: "#4a6741" },
      { role: "leaf-dark",    hex: "#2d7a2d" },
      { role: "leaf",         hex: "#52a852" },
      { role: "leaf-light",   hex: "#7cc97c" },
      { role: "sunlight",     hex: "#d4e88a" },
      { role: "sky",          hex: "#a8d4e6" },
      { role: "flower",       hex: "#e8c86a" },
    ],
  },
  ocean: {
    name: "Ocean",
    description: "Deep blues and teals for underwater or coastal scenes",
    colors: [
      { role: "abyss",      hex: "#020c1b" },
      { role: "deep",       hex: "#0a1f44" },
      { role: "dark-water", hex: "#0d3b6e" },
      { role: "water",      hex: "#1a6b9a" },
      { role: "mid-water",  hex: "#2596c4" },
      { role: "shallow",    hex: "#47b8d4" },
      { role: "foam",       hex: "#8dd8e8" },
      { role: "white-cap",  hex: "#d8f4fc" },
      { role: "sand",       hex: "#e8d5a0" },
      { role: "coral",      hex: "#f08060" },
    ],
  },
  fire: {
    name: "Fire",
    description: "Warm ember and flame palette",
    colors: [
      { role: "ash",        hex: "#1a0a00" },
      { role: "coal",       hex: "#3d1500" },
      { role: "ember-dark", hex: "#7a2900" },
      { role: "ember",      hex: "#b84000" },
      { role: "flame-dark", hex: "#e05800" },
      { role: "flame",      hex: "#f07000" },
      { role: "flame-mid",  hex: "#f8a030" },
      { role: "flame-light",hex: "#ffd060" },
      { role: "core",       hex: "#fff4a0" },
      { role: "smoke",      hex: "#888080" },
    ],
  },
  retro: {
    name: "Retro",
    description: "80s synthwave neons on dark backgrounds",
    colors: [
      { role: "void",       hex: "#0a0015" },
      { role: "dark",       hex: "#150030" },
      { role: "purple",     hex: "#2d0060" },
      { role: "magenta",    hex: "#c000c0" },
      { role: "hot-pink",   hex: "#ff00aa" },
      { role: "cyan",       hex: "#00ffff" },
      { role: "electric",   hex: "#00d4ff" },
      { role: "teal",       hex: "#00a8a0" },
      { role: "yellow",     hex: "#ffee00" },
      { role: "white",      hex: "#ffffff" },
    ],
  },
};

const MOOD_KEYWORDS: Record<string, string[]> = {
  nes:      ["mario", "nintendo", "nes", "retro", "8-bit", "8bit", "classic"],
  gameboy:  ["gameboy", "game boy", "monochrome", "green", "handheld", "portable"],
  pico8:    ["pico", "pico8", "pico-8", "fantasy", "indie", "quirky"],
  cga:      ["cga", "dos", "pc", "ibm", "old school", "oldschool"],
  endesga32:["endesga", "warm", "earthy", "adventurer", "rpg", "dungeon"],
  forest:   ["forest", "nature", "tree", "leaf", "green", "natural", "jungle", "wood"],
  ocean:    ["ocean", "sea", "water", "underwater", "aquatic", "beach", "wave", "fish"],
  fire:     ["fire", "flame", "lava", "hot", "dragon", "volcano", "ember", "burn"],
  retro:    ["synthwave", "neon", "80s", "cyberpunk", "vaporwave", "night", "glow", "laser"],
};

function matchPalette(mood?: string): string {
  if (!mood || typeof mood !== "string") return "pico8";
  const lower = mood.toLowerCase();
  for (const [key, keywords] of Object.entries(MOOD_KEYWORDS)) {
    if (keywords.some((kw) => lower.includes(kw))) return key;
  }
  return "pico8"; // safe default
}

// ── Sprite generation plan templates ──────────────────────────────────────
function buildSpritePlan(
  description: string,
  width: number,
  height: number,
  paletteKey: string
): string {
  const palette = BUILTIN_PALETTES[paletteKey] ?? BUILTIN_PALETTES["pico8"];
  const cx = Math.floor(width / 2);
  const cy = Math.floor(height / 2);

  return `# Sprite Generation Plan: "${description}"
Canvas: ${width}×${height} pixels
Palette: ${palette.name} — ${palette.description}

## Step-by-step instructions:

### 1. Setup
- Call \`create_canvas\` with width=${width}, height=${height}
- Call \`create_palette\` with name="${palette.name}"
- Add palette colors using \`add_palette_color\` for each:
${palette.colors.map((c) => `  • ${c.role}: ${c.hex}`).join("\n")}

### 2. Background
- Call \`fill_area\` at (0,0) with the background color (${palette.colors[0].hex})
  OR leave transparent if sprite needs a transparent background.

### 3. Layer strategy for "${description}"
- Layer 0 (bottom): Background / environment details (leave transparent for game sprites)
- Layer 1: Main sprite silhouette & flat base colors — use \`draw_pixels\` or \`eval_gdscript\`
- Layer 2: Shading & highlights — keep 100% opaque hue-shifted palette colors (use \`generate_color_ramp\` + \`set_layer_clipping_mask\` on Layer 2 instead of semi-transparent black/white)
- Layer 3: Selective outline — use \`apply_outline\` (\`style: "sel_out"\`, \`connectivity: "cardinal"\`) or hand-tint in the darkest shadow color (${palette.colors[0].hex})

### 4. Drawing approach
Center of canvas: (${cx}, ${cy})

For pixel art at ${width}×${height}:
- Use \`draw_pixels\` or \`eval_gdscript\` for high-density shapes and clusters
- Use \`draw_line\` / \`draw_curve\` with \`pixel_perfect: true\` for clean 1px contours without L-doubles
- Use \`draw_ellipse\` / \`draw_polygon\` for round and organic silhouettes
- Use \`draw_9slice\` for crisp beveled pixel-art UI frames and HUD elements
- Use \`fill_area\` to flood-fill closed regions

### 5. Shading guide
- Outline color: ${palette.colors[0].hex} (darkest chromatic shadow, avoid pure #000000 when possible)
- Base/primary color: ${palette.colors[2]?.hex ?? palette.colors[1].hex}
- Shadow: ${palette.colors[1]?.hex ?? palette.colors[0].hex} (cooler hue-shifted)
- Highlight: ${palette.colors[palette.colors.length - 1].hex} (warmer hue-shifted)

### 6. Workflow & QA reminder
- After blocking the silhouette, call \`capture_canvas_image\` with \`mode: "silhouette"\` and \`dual_scale: true\`
- After shading, run \`audit_pixel_art\` (\`return_overlay_image: true\`) and \`capture_canvas_image\` (\`mode: "value_check"\`) to verify cluster economy, zero banding, and crisp value hierarchy
- For multi-frame animations, inspect with \`capture_contact_sheet\` and lock foot drift with \`align_cel\`
- Call \`export_godot_spriteframes\`, \`export_aseprite_json\`, or \`export_image\` when ready

### 7. Pixel art best practices
- Keep outlines 1px thick and avoid 2×2 L-corner doubles
- Use no more than ${Math.min(palette.colors.length, 8)} colors for ${width}≤16px sprites
- Anchor lighting consistently (e.g. top-left) — never pillow-shade around the silhouette
- Keep interior color-orphan rate under 5% (prefer clean 2–4px clusters over scattered 1px noise)`;
}

// ─────────────────────────────────────────────────────────────────────────────
export function registerAiHelperTools(server: McpServer): void {

  // ── describe_canvas ──────────────────────────────────────────────────────
  server.tool(
    "describe_canvas",
    "Get a comprehensive description of the current canvas state — dimensions, layers, frames, FPS, and a pixel-color snapshot. Use this before drawing to understand what's already there.",
    {
      snapshot_width: coerceInt(1, 64).default(32)
        .describe("Width of pixel snapshot to include (keep small, ≤64)"),
      snapshot_height: coerceInt(1, 64).default(32)
        .describe("Height of pixel snapshot to include"),
    },
    async ({ snapshot_width, snapshot_height }) => {
      // Gather all canvas state in parallel
      const [infoRes, layersRes, framesRes, snapshotRes] = await Promise.all([
        sendCommand("get_canvas_info", {}),
        sendCommand("get_layers", {}),
        sendCommand("get_frames", {}),
        sendCommand("get_canvas_snapshot", { x: 0, y: 0, width: snapshot_width, height: snapshot_height }),
      ]);

      const lines: string[] = ["# Canvas Description\n"];

      // Canvas info
      if (infoRes.success && infoRes.data) {
        const d = infoRes.data;
        lines.push(`## Canvas`);
        lines.push(`- Name: ${d.name}`);
        lines.push(`- Size: ${d.width}×${d.height} pixels`);
        lines.push(`- Current frame: ${d.current_frame}, Current layer: ${d.current_layer}`);
        lines.push(`- Layers: ${d.layers}, Frames: ${d.frames}\n`);
      }

      // Layers
      if (layersRes.success && layersRes.data) {
        const layers = layersRes.data.layers as Array<{ index: number; name: string; visible: boolean; locked: boolean; opacity: number; blend_mode: number; type: string }>;
        lines.push(`## Layers (${layers.length} total, current: ${layersRes.data.current_layer})`);
        for (const l of layers) {
          const vis = l.visible ? "👁 visible" : "🚫 hidden";
          const lock = l.locked ? " 🔒" : "";
          lines.push(`- [${l.index}] "${l.name}" | ${l.type} | ${vis}${lock} | opacity: ${Math.round(l.opacity * 100)}% | blend: ${l.blend_mode}`);
        }
        lines.push("");
      }

      // Frames
      if (framesRes.success && framesRes.data) {
        const frames = framesRes.data.frames as Array<{ index: number; duration: number; cels: number }>;
        lines.push(`## Animation (${frames.length} frames, current: ${framesRes.data.current_frame})`);
        for (const f of frames) {
          lines.push(`- [${f.index}] duration: ${f.duration}x, cels: ${f.cels}`);
        }
        lines.push("");
      }

      // Snapshot
      if (snapshotRes.success && snapshotRes.data) {
        const d = snapshotRes.data;
        const colors = d.colors as string[];
        const grid = d.grid as number[][];
        lines.push(`## Pixel Snapshot (top-left ${d.width}×${d.height})`);
        lines.push(`Colors (${colors.length} unique): ${colors.map((c: string, i: number) => `${i}=${c}`).join(", ")}`);

        const isEmpty = colors.length === 1 && (colors[0] === "00000000" || colors[0] === "ffffff00");
        if (isEmpty) {
          lines.push("Canvas appears to be blank/transparent.\n");
        } else {
          lines.push("Grid (index → color above):");
          lines.push("```");
          for (const row of grid) {
            lines.push(row.map((idx: number) => String(idx).padStart(2)).join(" "));
          }
          lines.push("```\n");
        }
      }

      lines.push("## Ready to draw?\nUse `draw_pixels` for batch drawing, `switch_cel` to change active layer/frame, and `get_canvas_snapshot` to check progress.");

      return {
        content: [{ type: "text" as const, text: lines.join("\n") }],
      };
    }
  );

  // ── suggest_palette ──────────────────────────────────────────────────────
  server.tool(
    "suggest_palette",
    "Suggest a pixel-art color palette based on a mood, theme, or style keyword. Returns hex colors with semantic roles (background, primary, shadow, etc.) ready to use with add_palette_color.",
    {
      theme: z.string().describe(
        "Mood or style — e.g. 'forest', 'ocean', 'fire', 'retro', 'NES', 'Game Boy', 'PICO-8', 'cyberpunk', 'RPG dungeon'"
      ),
      list_all: coerceBool().default(false)
        .describe("If true, list all available built-in palettes instead of matching"),
    },
    async ({ theme, list_all }) => {
      if (list_all) {
        const lines = ["# Available Built-in Palettes\n"];
        for (const [key, pal] of Object.entries(BUILTIN_PALETTES)) {
          lines.push(`## ${pal.name} (key: "${key}")`);
          lines.push(`${pal.description}`);
          lines.push(`Colors: ${pal.colors.map((c) => `${c.role}(${c.hex})`).join(", ")}\n`);
        }
        return { content: [{ type: "text" as const, text: lines.join("\n") }] };
      }

      const key = matchPalette(theme);
      const palette = BUILTIN_PALETTES[key];

      const lines = [
        `# Palette Suggestion for "${theme}"`,
        `Matched: **${palette.name}** — ${palette.description}\n`,
        `## Colors (${palette.colors.length} total)`,
      ];
      for (const c of palette.colors) {
        lines.push(`- **${c.role}**: \`${c.hex}\``);
      }
      lines.push(`\n## How to apply`);
      lines.push(`1. Call \`create_palette\` with name="${palette.name}" width=${Math.min(8, palette.colors.length)} height=${Math.ceil(palette.colors.length / 8)}`);
      lines.push(`2. For each color above, call \`add_palette_color\` with the hex value`);
      lines.push(`3. Use \`set_color\` to pick from the palette before drawing`);
      lines.push(`\nOr call \`suggest_palette\` with list_all=true to see all available palettes.`);

      return { content: [{ type: "text" as const, text: lines.join("\n") }] };
    }
  );

  // ── generate_sprite ──────────────────────────────────────────────────────
  server.tool(
    "generate_sprite",
    "Generate a step-by-step drawing plan for a pixel art sprite. Returns instructions the AI should follow using draw_pixels, draw_line, etc. This is a planning tool — you still execute the steps.",
    {
      description: z.string().describe(
        "What to draw — e.g. 'a red mushroom with white spots, Mario style', 'a blue gem', 'a walking human character (4 frames)'"
      ),
      width: coerceInt(8, 4096).default(16)
        .describe("Canvas width in pixels (up to 4096)"),
      height: coerceInt(8, 4096).default(16)
        .describe("Canvas height in pixels (up to 4096)"),
      style: z.string().default("pico8")
        .describe("Palette/style — e.g. 'nes', 'gameboy', 'pico8', 'forest', 'retro'"),
      animated: coerceBool().default(false)
        .describe("If true, include multi-frame animation guidance"),
      frames: coerceInt(2, 16).default(4)
        .describe("Number of animation frames (only used if animated=true)"),
    },
    async ({ description, width, height, style, animated, frames }) => {
      const paletteKey = matchPalette(style);
      let plan = buildSpritePlan(description, width, height, paletteKey);

      if (animated) {
        plan += `\n\n## Animation Plan (${frames} frames)\n`;
        plan += `For a ${frames}-frame animation of "${description}":\n\n`;
        plan += `### Frame-by-frame workflow:\n`;
        for (let i = 0; i < frames; i++) {
          plan += `**Frame ${i}:**\n`;
          if (i === 0) {
            plan += `- Draw the base pose using the layer strategy above\n`;
            plan += `- Call \`switch_frame\` with index=0 when done\n`;
          } else {
            plan += `- Call \`duplicate_frame\` to copy frame ${i - 1}\n`;
            plan += `- Call \`switch_frame\` index=${i}\n`;
            plan += `- Modify pixels that change between frames using \`draw_pixels\`\n`;
            plan += `- Call \`clear_cel\` on specific layers then redraw changed parts\n`;
          }
          plan += `\n`;
        }
        plan += `### Timing:\n`;
        plan += `- Call \`set_fps\` with fps=8 for a smooth walk cycle\n`;
        plan += `- Use \`set_frame_duration\` on key frames if you need hold frames\n\n`;
        plan += `### Export:\n`;
        plan += `- Call \`export_animation\` with mode="spritesheet" to get all frames in one image\n`;
        plan += `- Or mode="frames" for individual PNGs\n`;
      }

      plan += `\n\n## Quick-start commands:\n`;
      plan += `\`\`\`\n`;
      plan += `1. create_canvas(width=${width}, height=${height})\n`;
      plan += `2. suggest_palette(theme="${style}") → add_palette_color for each\n`;
      plan += `3. describe_canvas() → verify setup\n`;
      plan += `4. draw_pixels(pixels=[...]) → draw your sprite\n`;
      plan += `5. get_canvas_snapshot() → verify result\n`;
      plan += `6. export_image(path="/path/to/output.png")\n`;
      plan += `\`\`\``;

      return { content: [{ type: "text" as const, text: plan }] };
    }
  );

  // ── generate_scene_plan ──────────────────────────────────────────────────
  server.tool(
    "generate_scene_plan",
    "Generate an architectural scene composition plan for full-scale pixel art landscapes and environments. Returns rule-of-thirds framing, horizon height, depth planes, recommended layer stack with blend modes, and procedural generation playbook.",
    {
      description: z.string().describe(
        "Scene description — e.g. 'Aurora night scene over alpine lake with lit log cabin', 'Cyberpunk metropolis skyline with rain reflections', 'Sunken ancient temple in deep ocean'"
      ),
      width: coerceInt(16, 4096).default(320).describe("Canvas width in pixels"),
      height: coerceInt(16, 4096).default(240).describe("Canvas height in pixels"),
      style: z.string().default("night").describe("Atmospheric style / lighting mood — e.g. 'night', 'cyberpunk', 'sunset', 'forest', 'desert'"),
      horizon_ratio: coerceFloat(0.1, 0.9).default(0.6).describe("Horizon height ratio (0.33 = high sky, 0.5 = center, 0.6 = lower third golden ratio)"),
    },
    async ({ description, width, height, style, horizon_ratio }) => {
      const horizonY = Math.round(height * horizon_ratio);
      const skyHeight = horizonY;
      const groundHeight = height - horizonY;
      const paletteKey = matchPalette(style);

      let plan = `# 🏞️ Scene Composition Plan: "${description}"\n\n`;
      plan += `## 📐 Framing & Canvas Dimensions\n`;
      plan += `- **Resolution**: ${width}×${height} pixels (Suggested palette: \`${paletteKey}\`)\n`;
      plan += `- **Horizon Line**: Y = ${horizonY} (Sky: ${skyHeight} px, Ground/Water: ${groundHeight} px)\n`;
      plan += `- **Rule of Thirds Focal Points**:\n`;
      plan += `  - Primary focal region: (${Math.round(width * 0.67)}, ${Math.round(height * 0.67)})\n`;
      plan += `  - Secondary interest: (${Math.round(width * 0.33)}, ${Math.round(height * 0.33)})\n\n`;

      plan += `## 🎨 Atmosphere & Value Hierarchy\n`;
      plan += `- **Atmospheric Perspective**: Distant layers must have lower contrast and shift toward ambient sky tint.\n`;
      plan += `- **Lighting Contrast**: Keep large fields in deep or muted tones so key specular lights read sharply.\n\n`;

      plan += `## 🥞 Recommended Layer Stack (Bottom → Top)\n`;
      plan += `*Tip: You can now target layers by their names directly (e.g. \`layer: "Sky"\`) without worrying about index shifts!*\n\n`;
      plan += `1. **Layer: \`Sky\`** (Opacity: 100%, Normal)\n`;
      plan += `   - Base sky gradient from Y=0 to Y=${horizonY} using \`apply_gradient\` (dither: true)\n`;
      plan += `2. **Layer: \`Celestials\`** (Opacity: 100%, Normal or Add)\n`;
      plan += `   - Stars, moon, nebulae, aurora striations (\`draw_line\` / \`draw_pixels_fast\`)\n`;
      plan += `3. **Layer: \`Backdrop_Far\`** (Opacity: 100%, Normal)\n`;
      plan += `   - Distant mountain ridges, far city silhouettes (filled polygon or \`eval_gdscript\` noise)\n`;
      plan += `4. **Layer: \`Midground_Terrain\`** (Opacity: 100%, Normal)\n`;
      plan += `   - Hills, tree lines, lake/water body filling Y=${horizonY}..${height}\n`;
      plan += `5. **Layer: \`Reflections\`** (Opacity: 60-80%, Screen or Normal)\n`;
      plan += `   - Horizontal wavelets and inverse-square falloff reflections over water\n`;
      plan += `6. **Layer: \`Foreground_Hero\`** (Opacity: 100%, Normal)\n`;
      plan += `   - Main cabin, hero character, foreground cliffs/branches\n`;
      plan += `7. **Layer: \`Lighting_Glow\`** (BlendMode: Add / Screen)\n`;
      plan += `   - Window illumination, lantern bloom via \`apply_gradient\` (shape: "radial", falloff: "inverse_square", blend: true)\n`;
      plan += `8. **Layer: \`Vignette\`** (Opacity: 25-40%, Multiply or Normal)\n`;
      plan += `   - Subtle edge shading to pull focus into center composition\n\n`;

      plan += `## ⚡ Procedural Acceleration Tips\n`;
      plan += `- Use \`eval_gdscript\` for noise textures, water ripples, and mountain fractals (runs in milliseconds inside Pixelorama).\n`;
      plan += `- Use \`draw_pixels_fast\` with flat arrays \`[x, y, color, ...]\` for thousands of star/detail dots.\n`;
      plan += `- Use \`capture_canvas_image\` with \`max_size: 512\` to inspect composition during generation.\n`;

      return { content: [{ type: "text" as const, text: plan }] };
    }
  );

  server.tool(
    "validate_sprite",
    "Run QA and sanity checks on a single cel, an animation tag, or an entire multi-frame strip: detect enclosed accidental transparent holes, stray orphan pixels, count unique colors, compute bounding boxes, and optionally validate every pixel against a named Pixelorama palette (e.g. 'haven_master' or 'active') or explicit allowed_colors list.",
    {
      all_layers: coerceBool()
        .default(false)
        .describe("If true, composite all visible layers for analysis; if false, analyze target layer only"),
      frame: coerceInt().optional().describe("Single frame index (defaults to current frame when no multi-frame selector is given)"),
      ...frameRangeFields,
      layer: layerHandleSchema.describe("Target layer index, stable ID, or name (defaults to current layer; ignored if all_layers=true)"),
      check_holes: coerceBool().default(true).describe("Detect transparent holes completely enclosed by solid pixels"),
      solid_threshold: coerceFloat(0, 1).default(0.5).describe("Alpha threshold (0.0 to 1.0) to treat a pixel as solid boundary for enclosed hole detection"),
      check_orphans: coerceBool().default(true).describe("Detect isolated stray pixels floating with no neighbors"),
      orphan_distance: coerceInt(1, 5).default(1).describe("Search distance for stray pixel neighbors"),
      palette: z
        .string()
        .optional()
        .describe("Optional Pixelorama palette name (e.g. 'haven_master', or 'active' for the currently selected palette) to verify all pixels stay within allowed colors"),
      allowed_colors: safeJsonArray(z.string(), 1)
        .optional()
        .describe("Optional explicit list of allowed hex colors (e.g. ['#1a1020', '#ffffff']) for palette compliance checking"),
      palette_tolerance: coerceFloat(0, 1)
        .default(0)
        .describe("Color distance tolerance for palette compliance (0.0 = exact 8-bit RGB match)"),
      ignore_alpha_for_palette: coerceBool()
        .default(true)
        .describe("If true (default), matches pixel RGB against palette colors regardless of alpha channel"),
    },
    async ({
      all_layers,
      frame,
      frames,
      from_frame,
      to_frame,
      tag,
      all_frames,
      layer,
      check_holes,
      solid_threshold,
      check_orphans,
      orphan_distance,
      palette,
      allowed_colors,
      palette_tolerance,
      ignore_alpha_for_palette,
    }) => {
      const params: Record<string, unknown> = {
        all_layers,
        check_holes,
        solid_threshold,
        check_orphans,
        orphan_distance,
        palette_tolerance,
        ignore_alpha_for_palette,
      };
      if (frame !== undefined) params.frame = frame;
      if (frames !== undefined) params.frames = frames;
      if (from_frame !== undefined) params.from_frame = from_frame;
      if (to_frame !== undefined) params.to_frame = to_frame;
      if (tag !== undefined) params.tag = tag;
      if (all_frames !== undefined) params.all_frames = all_frames;
      if (layer !== undefined) params.layer = layer;
      if (palette !== undefined) params.palette = palette;
      if (allowed_colors !== undefined) params.allowed_colors = allowed_colors;

      const result = await sendCommand("validate_sprite", params);
      if (result.success && result.data) {
        const d = result.data;

        if (d.multi_frame) {
          const tagNote = d.tag ? ` (tag: "${d.tag}")` : "";
          let report = `## 🛡️ Multi-Frame Sprite QA Report [${d.frames_checked} frames${tagNote}, layer:${d.all_layers ? "all" : `${d.layer} ("${d.layer_name}")`}]\n`;
          report += `- **Frames Checked**: [${(d.frame_indices as number[]).join(", ")}]\n`;
          report += `- **Empty Frames**: ${(d.empty_frames as number[]).length === 0 ? "✅ None" : `⚠️ [${(d.empty_frames as number[]).join(", ")}]`}\n`;
          report += `- **Unique Colors (union)**: ${d.union_unique_color_count} (${(d.union_unique_colors as string[]).slice(0, 32).join(", ")}${(d.union_unique_colors as string[]).length > 32 ? ", ..." : ""})\n`;
          report += `- **Total Enclosed Holes**: ${d.total_holes === 0 ? "✅ 0" : `⚠️ ${d.total_holes}`}\n`;
          report += `- **Total Stray/Orphan Pixels**: ${d.total_stray_pixels === 0 ? "✅ 0" : `⚠️ ${d.total_stray_pixels}`}\n`;
          if (check_orphans && d.total_interior_color_orphans !== undefined) {
            const meanRate = Number(d.mean_orphan_rate_pct ?? 0);
            const totalInt = Number(d.total_interior_color_orphans ?? 0);
            report += `- **Total Interior Color Orphans**: ${totalInt === 0 ? "✅ 0" : `⚠️ ${totalInt}`} (mean orphan rate: ${meanRate}%)\n`;
          }

          if (d.palette_name !== undefined) {
            if (d.palette_compliant) {
              report += `- **Palette Compliance ("${d.palette_name}")**: ✅ 100% compliant (0 off-palette pixels)\n`;
            } else {
              report += `- **Palette Compliance ("${d.palette_name}")**: ⚠️ ${d.total_off_palette_pixels} off-palette pixel(s) across ${d.off_palette_color_count} color(s):\n`;
              for (const oc of (d.off_palette_colors as Array<{ color: string; count: number; frames: number[]; sample_coords: number[][] }>).slice(0, 20)) {
                const samples = oc.sample_coords.map((c) => `f${c[0]}(${c[1]},${c[2]})`).join(", ");
                report += `  - \`${oc.color}\`: ${oc.count} px on frames [${oc.frames.join(",")}] (samples: ${samples})\n`;
              }
            }
          }

          report += `\n### Per-Frame Breakdown\n`;
          for (const fr of d.per_frame as Array<Record<string, unknown>>) {
            if (fr.empty) {
              report += `- Frame ${fr.frame}: ⚠️ EMPTY\n`;
              continue;
            }
            const b = fr.bounds as { x: number; y: number; width: number; height: number };
            const issues: string[] = [];
            if (Number(fr.enclosed_hole_count) > 0) issues.push(`${fr.enclosed_hole_count} hole(s)`);
            if (Number(fr.stray_pixel_count) > 0) issues.push(`${fr.stray_pixel_count} stray(s)`);
            if (Number(fr.interior_color_orphan_count) > 0) issues.push(`${fr.interior_color_orphan_count} color orphan(s) (${fr.orphan_rate_pct}%)`);
            if (fr.palette_compliant === false) issues.push(`${fr.off_palette_pixel_count} off-palette px`);
            const status = issues.length === 0 ? "✅" : `⚠️ ${issues.join(", ")}`;
            report += `- Frame ${fr.frame}: ${status} | ${fr.non_transparent_pixels} px | ${fr.unique_color_count} colors | bbox (${b.x},${b.y}) ${b.width}×${b.height}\n`;
          }

          return { content: [{ type: "text" as const, text: report }] };
        }

        if (d.empty) {
          return {
            content: [
              {
                type: "text" as const,
                text: `⚠️ Sprite QA: Target is completely EMPTY (0 opaque pixels) [frame:${d.frame}, layer:${d.layer}].`,
              },
            ],
          };
        }

        const fullyOpaque = d.fully_opaque_pixels ?? d.total_opaque_pixels;
        const semiTrans = d.semi_transparent_pixels ?? 0;
        let report = `## 🛡️ Sprite QA Report [frame:${d.frame}, layer:${d.layer}]\n`;
        report += `- **Pixels**: ${d.non_transparent_pixels ?? d.total_opaque_pixels} non-transparent (${fullyOpaque} fully opaque, ${semiTrans} semi-transparent)\n`;
        report += `- **Bounding Box**: (${d.bounds.x}, ${d.bounds.y}) size ${d.bounds.width}×${d.bounds.height} (Canvas: ${d.canvas_size.width}×${d.canvas_size.height})\n`;
        report += `- **Unique Colors**: ${d.unique_color_count} (${d.unique_colors.join(", ")})\n`;

        if (d.palette_name !== undefined) {
          if (d.palette_compliant) {
            report += `- **Palette Compliance ("${d.palette_name}")**: ✅ 100% compliant (0 off-palette pixels)\n`;
          } else {
            report += `- **Palette Compliance ("${d.palette_name}")**: ⚠️ ${d.off_palette_pixel_count} off-palette pixel(s) across ${d.off_palette_color_count} color(s):\n`;
            for (const oc of (d.off_palette_colors as Array<{ color: string; count: number; sample_coords: number[][] }>).slice(0, 20)) {
              const samples = oc.sample_coords.map((c) => `(${c[0]},${c[1]})`).join(", ");
              report += `  - \`${oc.color}\`: ${oc.count} px (samples: ${samples})\n`;
            }
          }
        }

        if (d.enclosed_hole_count === 0) {
          report += `- **Enclosed Holes**: ✅ None detected\n`;
        } else {
          report += `- **Enclosed Holes**: ⚠️ Found ${d.enclosed_hole_count} hole(s):\n`;
          for (let i = 0; i < d.enclosed_holes.length; i++) {
            const h = d.enclosed_holes[i];
            report += `  - Hole #${i + 1}: ${h.pixel_count} px at center (${h.center[0]}, ${h.center[1]}), bbox: ${h.bounds.width}×${h.bounds.height}\n`;
          }
        }

        if (d.stray_pixel_count === 0) {
          report += `- **Floating Stray Pixels**: ✅ None detected\n`;
        } else {
          report += `- **Floating Stray Pixels**: ⚠️ Found ${d.stray_pixel_count} stray pixel(s):\n`;
          for (const s of d.stray_pixels.slice(0, 15)) {
            report += `  - (${s.x}, ${s.y}) color: ${s.color}\n`;
          }
          if (d.stray_pixel_count > 15) {
            report += `  - ... and ${d.stray_pixel_count - 15} more\n`;
          }
        }

        if (check_orphans && d.orphan_rate_pct !== undefined) {
          const orphanRate = Number(d.orphan_rate_pct);
          const interiorOrphans = Number(d.interior_color_orphan_count ?? 0);
          const ditherPx = Number(d.dither_checker_pixels ?? 0);
          const orphanIcon = orphanRate <= 5.0 ? "✅" : "⚠️";
          report += `- **Interior Color Orphans**: ${orphanIcon} ${interiorOrphans} pixel(s) (${orphanRate}% total orphan rate, ${ditherPx} dither px excluded)\n`;
        }

        return {
          content: [
            {
              type: "text" as const,
              text: report,
            },
          ],
        };
      }
      return { content: [{ type: "text" as const, text: `❌ ${result.error}` }] };
    }
  );

  // ── get_layer_markers ────────────────────────────────────────────────────
  server.tool(
    "get_layer_markers",
    "Extract all non-transparent pixel coordinates from a specific layer (including HIDDEN layers like 'anchors', 'sockets', or 'hitboxes') across one or all animation frames, grouped by hex color as { frame: { '#rrggbb': [[x, y], ...] } }. Eliminates having to unpack .pxo ZIP files manually.",
    {
      layer: layerHandleSchema.describe("Target layer index, stable ID, or name (works on hidden layers too, e.g. 'anchors')"),
      frame: coerceInt(0).optional().describe("Optional single frame index (if omitted along with range/tag options, scans ALL frames)"),
      ...frameRangeFields,
      include_alpha: coerceBool().default(false).describe("If true, formats hex keys as #rrggbbaa instead of #rrggbb"),
      include_empty_frames: coerceBool().default(false).describe("If true, includes empty {} entries for frames with no markers"),
      min_alpha: coerceFloat(0, 1).default(0.01).describe("Minimum alpha value (0.0..1.0) to include a pixel as a marker"),
      colors: safeJsonArray(z.string(), 1)
        .optional()
        .describe("Optional filter list of hex colors to return (e.g. ['#ff00ff', '#00ffff'])"),
      max_pixels_per_frame: coerceInt(1, 65536)
        .default(4096)
        .describe("Safety cap on maximum marker pixels returned per frame (default: 4096)"),
    },
    async ({
      layer,
      frame,
      frames,
      from_frame,
      to_frame,
      tag,
      all_frames,
      include_alpha,
      include_empty_frames,
      min_alpha,
      colors,
      max_pixels_per_frame,
    }) => {
      const params: Record<string, unknown> = {
        include_alpha,
        include_empty_frames,
        min_alpha,
        max_pixels_per_frame,
      };
      if (layer !== undefined) params.layer = layer;
      if (frame !== undefined) params.frame = frame;
      if (frames !== undefined) params.frames = frames;
      if (from_frame !== undefined) params.from_frame = from_frame;
      if (to_frame !== undefined) params.to_frame = to_frame;
      if (tag !== undefined) params.tag = tag;
      if (all_frames !== undefined) params.all_frames = all_frames;
      if (colors !== undefined) params.colors = colors;

      const result = await sendCommand("get_layer_markers", params);
      if (result.success && result.data) {
        const d = result.data;
        const visLabel = d.visible ? "visible" : "hidden";
        const truncNote =
          Array.isArray(d.truncated_frames) && d.truncated_frames.length > 0
            ? `\n⚠️ Truncated frames (hit max_pixels_per_frame=${max_pixels_per_frame}): [${(d.truncated_frames as number[]).join(", ")}]`
            : "";
        const text =
          `📍 Layer Markers for [${d.layer}] "${d.layer_name}" (${visLabel}) — ${d.total_markers} marker pixel(s) across ${(d.frames_scanned as number[]).length} frame(s)${truncNote}\n` +
          "```json\n" +
          JSON.stringify(d.markers, null, 2) +
          "\n```";
        return { content: [{ type: "text" as const, text }] };
      }
      return { content: [{ type: "text" as const, text: `❌ ${result.error}` }] };
    }
  );

  server.tool(
    "get_history",
    "Inspect the current UndoRedo action stack, history pointer, and available undo/redo states in Pixelorama.",
    {
      limit: coerceInt(1, 100).default(20).describe("Maximum recent actions to list"),
    },
    async ({ limit }) => {
      const result = await sendCommand("get_history", { limit });
      if (result.success && result.data) {
        const d = result.data;
        let text = `## 📜 UndoRedo History\n`;
        text += `- **Total Actions**: ${d.history_count}\n`;
        text += `- **Current Action**: #${d.current_action_index} ("${d.current_action_name || "None"}")\n`;
        text += `- **Can Undo**: ${d.can_undo ? "Yes ↩️" : "No"}\n`;
        text += `- **Can Redo**: ${d.can_redo ? "Yes ↪️" : "No"}\n`;
        if (d.active_cursor) {
          text += `- **Active Cursor**: frame ${d.active_cursor.frame}, layer ${d.active_cursor.layer} ("${d.active_cursor.layer_name}")\n`;
        }
        text += `\n### Recent Actions:\n`;
        if (!d.actions || d.actions.length === 0) {
          text += `  (No actions in stack)\n`;
        } else {
          for (const a of d.actions) {
            const marker = a.is_current ? "👉 " : "   ";
            text += `${marker}[#${a.index}] ${a.name}${a.is_current ? " (current)" : ""}\n`;
          }
        }
        return {
          content: [
            {
              type: "text" as const,
              text,
            },
          ],
        };
      }
      return { content: [{ type: "text" as const, text: `❌ ${result.error}` }] };
    }
  );
}
