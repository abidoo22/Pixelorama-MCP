/**
 * Comprehensive v3.0 Craft, QA & Production Exporters Integration Suite
 *
 * Tests all 4 Phases end-to-end through the real MCP server connected to the
 * live Pixelorama v0.3.0 bridge:
 *   1. Phase 1: WYSIWYG Compositor (ADD, MULTIPLY, SCREEN, clipping_mask, merge_layers)
 *      & P0 fixes (clean_isolated_pixels, check_seamless_tile, tween_cel by layer name,
 *      get_canvas_snapshot layer/frame).
 *   2. Phase 2: Pro QA & Diagnostic Vision (audit_pixel_art with planted defects + overlay PNG,
 *      validate_sprite orphan_rate_pct, capture_contact_sheet, capture_canvas_image modes
 *      [silhouette, value_check, tile_preview, onion_skin, diff, show_grid+show_rulers, dual_scale, layer]).
 *   3. Phase 3: Craft Primitives & Native APIs (rotate_cel rotsprite/rotxel, resize_canvas + undo,
 *      align_cel multi-frame baseline lock, draw_curve pixel_perfect, draw_9slice, apply_outline
 *      sel_out + cardinal + as_new_layer, named set_layer_blend_mode, set_layer_clipping_mask,
 *      set_layer_locked, set_layer_parent, OKLCH generate_color_ramp, OKLab+Bayer remap_to_palette,
 *      multi-frame eval_gdscript, native import_image).
 *   4. Phase 4: Production Exporters & Batch (export_godot_spriteframes combined single-PNG atlas +
 *      multi-tag AtlasTexture .tres + res:// + real durations; export_godot_tileset extruded +
 *      collision polygons + skip_empty; export_aseprite_json grid + meta.layers + meta.slices;
 *      batch_commands v3.0 allowlist + compact data summary).
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { createServer } from "../mcp-server/dist/server.js";
import { sendCommand } from "../mcp-server/dist/bridge/pixelorama_client.js";

const server = createServer();
const registeredTools = server._registeredTools;

const VISUAL_OUT_DIR = process.env.V3_VISUAL_DIR || fs.mkdtempSync(path.join(os.tmpdir(), "pix-mcp-v3-visual-"));
fs.mkdirSync(VISUAL_OUT_DIR, { recursive: true });

async function callTool(name, args = {}) {
  const tool = registeredTools[name];
  assert.ok(tool, `MCP tool '${name}' is not registered`);
  // Validate args through the real Zod inputSchema just like the MCP SDK does!
  const parsedArgs = tool.inputSchema ? tool.inputSchema.parse(args) : args;
  const res = await tool.handler(parsedArgs, {});
  const textParts = (res.content || []).filter((c) => c.type === "text").map((c) => c.text);
  const imageParts = (res.content || []).filter((c) => c.type === "image");
  return { raw: res, text: textParts.join("\n"), images: imageParts };
}

function saveImagePart(imagePart, filename) {
  assert.ok(imagePart && imagePart.data, `Expected PNG image data for ${filename}`);
  const buf = Buffer.from(imagePart.data, "base64");
  assert.equal(buf.subarray(0, 4).toString("hex"), "89504e47", `${filename} must be a valid PNG`);
  const outPath = path.join(VISUAL_OUT_DIR, filename);
  fs.writeFileSync(outPath, buf);
  return outPath;
}

async function testPhase1CompositorAndP0Fixes() {
  console.log("[1/5] Testing Phase 1: WYSIWYG Compositor & P0 Bug Fixes...");

  // 1A. WYSIWYG Compositor: ADD + clipping_mask + merge_layers
  await callTool("create_canvas", { width: 16, height: 16, name: "v3_compositor" });
  await callTool("draw_rect", { x: 2, y: 2, width: 10, height: 10, color: "#404040", filled: true });
  await callTool("add_layer", { name: "GlowAdd" });
  await callTool("draw_rect", { x: 0, y: 0, width: 16, height: 16, color: "#502010", filled: true });
  const bmRes = await callTool("set_layer_blend_mode", { layer: "GlowAdd", blend_mode: "add" });
  assert.ok(bmRes.text.includes("add"), `Expected named blend mode 'add', got: ${bmRes.text}`);
  const cmRes = await callTool("set_layer_clipping_mask", { layer: "GlowAdd", clipping_mask: true });
  assert.ok(cmRes.text.includes("clipping_mask set to true"), cmRes.text);

  // Check via get_palette_usage (uses _composite_frame_layers):
  // Outside (2..11, 2..11) MUST be transparent (clipped!), inside MUST be #404040 + #502010 = #906050!
  const usageRes = await sendCommand("get_palette_usage", { all_layers: true });
  assert.ok(usageRes.success, usageRes.error);
  assert.equal(usageRes.data.total_colored_pixels, 100, `Clipping mask should clip GlowAdd to 10x10=100 px, got ${usageRes.data.total_colored_pixels}`);
  const topColor = usageRes.data.colors[0].color.toLowerCase().slice(0, 7);
  assert.equal(topColor, "#906050", `Expected ADD blend #404040+#502010=#906050, got ${topColor}`);

  // Merge GlowAdd down into Layer 0 -> must preserve ADD + clipping_mask!
  const mergeRes = await callTool("merge_layers", { source_index: "GlowAdd", target_index: 0 });
  assert.ok(mergeRes.text.includes("✅"), mergeRes.text);
  const pxInside = await sendCommand("get_pixel", { x: 5, y: 5, layer: 0 });
  const pxOutside = await sendCommand("get_pixel", { x: 0, y: 0, layer: 0 });
  assert.equal(pxInside.data.color.toLowerCase().slice(0, 7), "#906050", `Merged pixel should match #906050, got ${pxInside.data.color}`);
  assert.equal(pxOutside.data.a, 0, `Merged clipped outside pixel should be transparent, got alpha=${pxOutside.data.a}`);

  // 1B. clean_isolated_pixels: stray_only preserves interior glint; absorb_interior absorbs without punching transparent holes!
  await callTool("create_canvas", { width: 16, height: 16, name: "v3_clean" });
  await callTool("draw_rect", { x: 4, y: 4, width: 6, height: 6, color: "#3060a0", filled: true });
  await callTool("draw_pixel", { x: 6, y: 6, color: "#ffffff" }); // interior glint / orphan
  await callTool("draw_pixel", { x: 0, y: 0, color: "#ff0000" }); // floating stray speck

  const cleanStray = await callTool("clean_isolated_pixels", { mode: "stray_only" });
  assert.ok(cleanStray.text.includes("1 floating strays erased"), cleanStray.text);
  const strayAfter = await sendCommand("get_pixel", { x: 0, y: 0 });
  const glintAfter = await sendCommand("get_pixel", { x: 6, y: 6 });
  assert.equal(strayAfter.data.a, 0, "Floating stray at (0,0) should be erased");
  assert.equal(glintAfter.data.color.toLowerCase().slice(0, 7), "#ffffff", "Interior glint at (6,6) must NOT be erased in stray_only mode");

  const cleanAbsorb = await callTool("clean_isolated_pixels", { mode: "absorb_interior" });
  assert.ok(cleanAbsorb.text.includes("1 interior orphans absorbed"), cleanAbsorb.text);
  const absorbed = await sendCommand("get_pixel", { x: 6, y: 6 });
  assert.equal(absorbed.data.color.toLowerCase().slice(0, 7), "#3060a0", "Interior orphan should absorb into #3060a0, never punch a hole");

  // 1C. check_seamless_tile(axis="x", fix_seams=true) preserves palette (0 interpolated off-palette colors)
  await callTool("create_canvas", { width: 16, height: 16, name: "v3_tile" });
  await callTool("draw_rect", { x: 0, y: 0, width: 8, height: 16, color: "#2d7a2d", filled: true });
  await callTool("draw_rect", { x: 8, y: 0, width: 8, height: 16, color: "#d82800", filled: true });
  const seamCheck = await callTool("check_seamless_tile", { axis: "x", fix_seams: false });
  assert.ok(seamCheck.text.includes("16 horizontal"), seamCheck.text);
  const seamFix = await callTool("check_seamless_tile", { axis: "x", fix_seams: true });
  assert.ok(seamFix.text.includes("100% palette preservation"), seamFix.text);
  const tileUsage = await sendCommand("get_palette_usage", { all_layers: true });
  assert.equal(tileUsage.data.unique_colors_count, 2, `fix_seams must NEVER create interpolated RGB colors; expected 2 colors, got ${tileUsage.data.unique_colors_count}`);

  // 1D. tween_cel with string layer name & get_canvas_snapshot with layer/frame
  await callTool("create_canvas", { width: 16, height: 16, name: "v3_tween" });
  await callTool("add_layer", { name: "Hero" });
  await callTool("add_frame", { count: 2 });
  await callTool("draw_pixel", { x: 2, y: 2, color: "#ffaa00", layer: "Hero", frame: 0 });
  const tweenRes = await sendCommand("tween_cel", { src_frame: 0, dst_frame: 2, layer: "Hero", dx: 4, dy: 0 });
  assert.ok(tweenRes.success, tweenRes.error);
  assert.equal(tweenRes.data.layer, 1, "tween_cel must resolve 'Hero' to layer index 1 (not 0)");
  const snapRes = await sendCommand("get_canvas_snapshot", { x: 0, y: 0, width: 10, height: 6, layer: "Hero", frame: 2 });
  assert.ok(snapRes.success && snapRes.data.frame === 2 && snapRes.data.layer === 1, "get_canvas_snapshot must honor layer & frame");
  assert.ok(snapRes.data.colors.some((c) => c.toLowerCase().startsWith("ffaa00")), "Frame 2 Hero cel should contain tweened pixel");

  console.log("  ✅ Phase 1 WYSIWYG Compositor & P0 fixes passed");
}

async function testPhase2QAAndVisualDiagnostics() {
  console.log("[2/5] Testing Phase 2: Pro QA Forensics & Diagnostic Vision...");

  // Build a 32x32 synthetic sprite with deliberate defects so audit_pixel_art catches all of them:
  // - Pillow-shaded disk + 1px banding ring + interior color orphans + 1 floating stray
  // - Near-duplicate colors (#3060a0 vs #3161a1) + 2x2 L-corner double on a diagonal sword
  await callTool("create_canvas", { width: 32, height: 32, name: "v3_qa_audit" });
  const setupCode = `
func run(api, img: Image, project, params: Dictionary):
\tvar cx := 16.0
\tvar cy := 16.0
\tfor y in range(32):
\t\tfor x in range(32):
\t\t\tvar d := Vector2(x - cx, y - cy).length()
\t\t\tif d <= 10.5 and d > 9.5:
\t\t\t\timg.set_pixel(x, y, Color.html("#1a1c2c"))
\t\t\telif d <= 9.5 and d > 8.5:
\t\t\t\timg.set_pixel(x, y, Color.html("#3060a0")) # 1px hugging band!
\t\t\telif d <= 8.5 and d > 5.0:
\t\t\t\timg.set_pixel(x, y, Color.html("#5a90d0"))
\t\t\telif d <= 5.0:
\t\t\t\timg.set_pixel(x, y, Color.html("#e8f4ff")) # bright centered pillow!
\t# Plant interior color orphans + near-duplicate color leak
\timg.set_pixel(15, 15, Color.html("#3161a1"))
\timg.set_pixel(17, 15, Color.html("#ff004d"))
\timg.set_pixel(16, 17, Color.html("#ffec27"))
\t# Plant floating stray speck
\timg.set_pixel(1, 1, Color.html("#00e436"))
\t# Plant 1px diagonal stroke with 2x2 L-corner doubles
\tvar stroke_col := Color.html("#ff77a8")
\timg.set_pixel(2, 24, stroke_col)
\timg.set_pixel(3, 24, stroke_col)
\timg.set_pixel(3, 25, stroke_col)
\timg.set_pixel(4, 25, stroke_col)
\timg.set_pixel(4, 26, stroke_col)
\treturn img
`;
  const evalRes = await callTool("eval_gdscript", { code: setupCode });
  assert.ok(evalRes.text.includes("⚡"), evalRes.text);

  // Run audit_pixel_art with overlay PNG
  const auditRes = await callTool("audit_pixel_art", {
    max_colors: 5,
    max_orphan_pct: 0.5,
    return_overlay_image: true,
    overlay_scale: 8,
  });
  assert.ok(auditRes.text.includes("FAIL"), `Expected FAIL due to stray + budget, got:\n${auditRes.text}`);
  assert.ok(auditRes.text.includes("floating strays"), auditRes.text);
  assert.ok(auditRes.text.includes("interior color orphans"), auditRes.text);
  assert.ok(auditRes.text.includes("near-duplicate"), auditRes.text);
  assert.ok(auditRes.text.includes("SUSPECTED"), `Expected pillow_shading SUSPECTED:\n${auditRes.text}`);
  assert.equal(auditRes.images.length, 1, "audit_pixel_art(return_overlay_image=true) must return defect overlay PNG");
  saveImagePart(auditRes.images[0], "01_audit_defect_overlay.png");

  // Verify raw JSON metrics from bridge too
  const rawAudit = await sendCommand("audit_pixel_art", { max_colors: 5 });
  assert.ok(rawAudit.data.primary_frame.orphans.floating_stray_pixels >= 1);
  assert.ok(rawAudit.data.primary_frame.orphans.interior_color_orphans >= 3);
  assert.ok(rawAudit.data.primary_frame.jaggies.l_double_count >= 1);
  assert.ok(rawAudit.data.primary_frame.banding.banding_pixel_count >= 4);
  assert.equal(rawAudit.data.primary_frame.shading.pillow_shading_suspected, true);
  assert.ok(rawAudit.data.primary_frame.palette.near_duplicate_count >= 1);

  // Verify validate_sprite also reports interior_color_orphan_count & orphan_rate_pct
  const valRes = await callTool("validate_sprite", { all_layers: true });
  assert.ok(valRes.text.includes("Interior Color Orphans"), valRes.text);
  assert.ok(valRes.text.includes("orphan rate"), valRes.text);

  // Diagnostic capture_canvas_image modes
  const capGrid = await callTool("capture_canvas_image", {
    scale: 8,
    background: "checker",
    show_grid: true,
    grid_step: 8,
    show_rulers: true,
    dual_scale: true,
  });
  assert.equal(capGrid.images.length, 1);
  assert.ok(!capGrid.text.includes("[downscaled"), "Upscaled capture must not be flagged as downscaled");
  saveImagePart(capGrid.images[0], "02_grid_rulers_dual_scale.png");

  const capSil = await callTool("capture_canvas_image", { mode: "silhouette", scale: 6 });
  saveImagePart(capSil.images[0], "03_silhouette.png");

  const capVal = await callTool("capture_canvas_image", { mode: "value_check", scale: 6, background: "dark" });
  saveImagePart(capVal.images[0], "04_value_check.png");

  const capTile = await callTool("capture_canvas_image", { mode: "tile_preview", tile_repeat_x: 3, tile_repeat_y: 2, scale: 2, background: "dark" });
  saveImagePart(capTile.images[0], "05_tile_preview.png");

  // Multi-frame animation audit + onion_skin + diff + contact sheet
  await callTool("create_canvas", { width: 24, height: 24, name: "v3_anim_qa" });
  await callTool("add_frame", { count: 3 }); // 4 frames: 0, 1, 2, 3
  await callTool("draw_rect", { x: 8, y: 10, width: 8, height: 10, color: "#4da6ff", frame: 0 });
  await callTool("draw_rect", { x: 8, y: 8, width: 8, height: 10, color: "#4da6ff", frame: 1 }); // 2px foot jitter!
  await callTool("draw_rect", { x: 8, y: 8, width: 8, height: 10, color: "#4da6ff", frame: 2 }); // duplicate of frame 1!
  await callTool("draw_rect", { x: 9, y: 10, width: 8, height: 10, color: "#4da6ff", frame: 3 });
  await callTool("set_frame_duration", { index: 1, duration: 1.5 });

  const animAudit = await sendCommand("audit_pixel_art", { all_frames: true });
  assert.equal(animAudit.data.animation.baseline_y_drift, 2, "Must detect 2px foot/baseline drift");
  assert.equal(animAudit.data.animation.duplicate_adjacent_frames.length, 1, "Must detect adjacent duplicate pair [1,2]");

  const capOnion = await callTool("capture_canvas_image", { frame: 1, mode: "onion_skin", onion_past: 1, onion_future: 1, scale: 6 });
  saveImagePart(capOnion.images[0], "06_onion_skin.png");

  const capDiff = await callTool("capture_canvas_image", { frame: 1, mode: "diff", compare_frame: 0, scale: 6 });
  assert.ok(capDiff.text.includes("changed:"), capDiff.text);
  saveImagePart(capDiff.images[0], "07_frame_diff.png");

  const sheetRes = await callTool("capture_contact_sheet", { all_frames: true, columns: 4, scale: 4, background: "checker" });
  assert.equal(sheetRes.images.length, 1);
  assert.ok(sheetRes.text.includes("4 frame(s)"), sheetRes.text);
  saveImagePart(sheetRes.images[0], "08_contact_sheet.png");

  console.log("  ✅ Phase 2 Pro QA Forensics & Diagnostic Vision passed");
}

async function testPhase3CraftAndLayerPrimitives() {
  console.log("[3/5] Testing Phase 3: Craft Primitives, Layers, OKLCH Ramps & Native Importer...");

  // 3A. align_cel fixes the 2px foot drift across all frames on v3_anim_qa!
  const alignRes = await callTool("align_cel", { horizontal: "center", baseline_y: 22, all_frames: true });
  assert.ok(alignRes.text.includes("Aligned 4 frame(s)"), alignRes.text);
  const afterAlignAudit = await sendCommand("audit_pixel_art", { all_frames: true });
  assert.equal(afterAlignAudit.data.animation.baseline_y_drift, 0, "align_cel(baseline_y=22) must reduce baseline_y_drift to 0");

  // 3B. resize_canvas + atomic undo
  await callTool("create_canvas", { width: 16, height: 16, name: "v3_resize" });
  await callTool("draw_pixel", { x: 0, y: 0, color: "#ff0000" });
  const rsz = await callTool("resize_canvas", { width: 24, height: 24, anchor: "center" });
  assert.ok(rsz.text.includes("16×16 → 24×24"), rsz.text);
  const shiftedPx = await sendCommand("get_pixel", { x: 4, y: 4 });
  assert.equal(shiftedPx.data.color.toLowerCase().slice(0, 7), "#ff0000", "resize_canvas(center) should offset (0,0) -> (4,4)");
  await callTool("undo", {});
  const infoAfterUndo = await sendCommand("get_canvas_info", {});
  assert.equal(infoAfterUndo.data.width, 16, "resize_canvas must be natively undoable back to 16x16");

  // 3C. draw_curve(pixel_perfect=true), draw_9slice, apply_outline(sel_out, cardinal, as_new_layer)
  await callTool("create_canvas", { width: 32, height: 32, name: "v3_craft" });
  const curveRes = await callTool("draw_curve", {
    x0: 2, y0: 28, cx1: 10, cy1: 4, cx2: 22, cy2: 4, x1: 30, y1: 28,
    color: "#ffd166", pixel_perfect: true,
  });
  assert.ok(curveRes.text.includes("Cubic Bezier curve drawn"), curveRes.text);
  const curveAudit = await sendCommand("audit_pixel_art", {});
  assert.equal(curveAudit.data.primary_frame.jaggies.l_double_count, 0, "pixel_perfect Bezier curve should have 0 L-corner doubles");

  await callTool("add_layer", { name: "UI" });
  const sliceRes = await callTool("draw_9slice", {
    x: 4, y: 6, width: 24, height: 16,
    border_color: "#1a1c2c", fill_color: "#3b5dc9", corner_style: "chamfer", bevel_width: 1,
    layer: "UI",
  });
  assert.ok(sliceRes.text.includes("9-Slice UI frame drawn"), sliceRes.text);
  const cornerCut = await sendCommand("get_pixel", { x: 4, y: 6, layer: "UI" });
  assert.equal(cornerCut.data.a, 0, "Chamfered 9-slice corner (4,6) must be transparent");

  await callTool("add_layer", { name: "Gem" });
  await callTool("draw_rect", { x: 10, y: 10, width: 8, height: 8, color: "#ef476f", layer: "Gem" });
  const outRes = await callTool("apply_outline", {
    layer: "Gem", style: "sel_out", connectivity: "cardinal", as_new_layer: true,
  });
  assert.ok(outRes.text.includes("sel_out, cardinal"), outRes.text);
  // Cardinal connectivity: (9, 9) diagonal corner must remain transparent, while (10, 9) top edge is tinted
  const diagCorner = await sendCommand("get_pixel", { x: 9, y: 9, layer: "Gem Outline" });
  const cardTop = await sendCommand("get_pixel", { x: 10, y: 9, layer: "Gem Outline" });
  assert.equal(diagCorner.data.a, 0, "cardinal outline must NOT paint diagonal corner (9,9)");
  assert.ok(cardTop.data.a > 0.9, "cardinal outline must paint top edge (10,9)");

  // 3D. rotate_cel arbitrary angle (rotsprite & rotxel)
  const rotRes = await callTool("rotate_cel", { angle: 25, algorithm: "rotsprite", layer: "Gem" });
  assert.ok(rotRes.text.includes("25° (algorithm: rotsprite)"), rotRes.text);
  const rotRes2 = await callTool("rotate_cel", { angle: -15, algorithm: "rotxel", layer: "Gem" });
  assert.ok(rotRes2.text.includes("-15° (algorithm: rotxel)"), rotRes2.text);

  // 3E. set_layer_locked, set_layer_parent, get_layers metadata
  await callTool("create_layer_group", { name: "CharacterGroup" });
  const lockRes = await callTool("set_layer_locked", { layer: "UI", locked: true });
  assert.ok(lockRes.text.includes("locked=true"), lockRes.text);
  const parentRes = await callTool("set_layer_parent", { layer: "Gem", parent: "CharacterGroup" });
  assert.ok(parentRes.text.includes('under group "CharacterGroup"'), parentRes.text);
  const layersRes = await sendCommand("get_layers", {});
  const gemLayer = layersRes.data.layers.find((l) => l.name === "Gem");
  assert.equal(gemLayer.parent_name, "CharacterGroup", "get_layers must report parent_name='CharacterGroup'");

  // 3F. OKLCH generate_color_ramp + add_to_palette + OKLab Bayer remap_to_palette
  await callTool("create_palette", { name: "v3_oklch_test", width: 8, height: 2 });
  const rampRes = await callTool("generate_color_ramp", {
    base_color: "#c0392b", steps: 5, light_mode: "warm_light_cool_shadow", add_to_palette: true,
  });
  assert.ok(rampRes.text.includes("OKLCH Hue-Shifted Color Ramp"), rampRes.text);
  assert.ok(rampRes.text.includes("Added 5 swatch(es)"), rampRes.text);

  const remapRes = await callTool("remap_to_palette", {
    palette: "active", dither: true, alpha_mode: "snap_binary", layer: "Gem",
  });
  assert.ok(remapRes.text.includes("OKLab + Bayer dither"), remapRes.text);

  // 3G. Multi-frame eval_gdscript (compile-once loop injecting frame_index & frame_t)
  await callTool("create_canvas", { width: 16, height: 16, name: "v3_mf_eval" });
  await callTool("add_frame", { count: 3 });
  const mfEval = await callTool("eval_gdscript", {
    all_frames: true,
    code: `
func run(api, img: Image, project, params: Dictionary):
\tvar fi: int = int(params["frame_index"])
\timg.set_pixel(2 + fi * 3, 8, Color.html("#00ffcc"))
\treturn img
`,
  });
  assert.ok(mfEval.text.includes("executed across 4 frame(s)"), mfEval.text);
  const f3px = await sendCommand("get_pixel", { x: 11, y: 8, frame: 3 });
  assert.equal(f3px.data.color.toLowerCase().slice(0, 7), "#00ffcc", "Multi-frame eval_gdscript must write frame_index=3 pixel at x=11");

  // 3H. Native Godot import_image (using saved PNG from Phase 2 + majority downscale + bg removal)
  const srcPng = path.join(VISUAL_OUT_DIR, "03_silhouette.png");
  const impRes = await callTool("import_image", {
    file_path: srcPng,
    target_width: 24,
    target_height: 24,
    downscale_mode: "majority",
    remove_background: true,
    tolerance: 0.1,
    palette: "pico8",
    create_new_canvas: true,
    canvas_name: "v3_imported",
  });
  assert.ok(impRes.text.includes("Image imported natively"), impRes.text);
  assert.ok(impRes.text.includes("24×24 px"), impRes.text);

  console.log("  ✅ Phase 3 Craft Primitives, Layers, OKLCH Ramps & Native Importer passed");
}

async function testPhase4ExportersAndBatch() {
  console.log("[4/5] Testing Phase 4: Combined SpriteFrames Atlas, Extruded TileSet, Aseprite Slices & Batch...");

  // Build a fake Godot 4 project root to test automatic res:// resolution!
  const fakeGodotProject = path.join(VISUAL_OUT_DIR, "demo_godot_project");
  const charsDir = path.join(fakeGodotProject, "assets", "characters");
  const tilesDir = path.join(fakeGodotProject, "assets", "tilesets");
  const aseDir = path.join(fakeGodotProject, "assets", "aseprite");
  fs.mkdirSync(charsDir, { recursive: true });
  fs.mkdirSync(tilesDir, { recursive: true });
  fs.mkdirSync(aseDir, { recursive: true });
  fs.writeFileSync(path.join(fakeGodotProject, "project.godot"), 'config_version=5\n[application]\nconfig/name="Demo"\n');

  // 4A. Multi-tag character sprite -> export_godot_spriteframes (default mode="atlas": ONE combined PNG!)
  await callTool("create_canvas", { width: 16, height: 16, name: "knight" });
  await callTool("add_frame", { count: 4 }); // 5 frames total: idle (0..1), walk (2..4)
  await callTool("set_fps", { fps: 10 });
  await callTool("set_frame_duration", { index: 1, duration: 1.5 });
  await callTool("add_animation_tag", { name: "idle", from_frame: 0, to_frame: 1 });
  await callTool("add_animation_tag", { name: "walk", from_frame: 2, to_frame: 4 });

  // Draw distinct recognizable knight poses across frames 0..4 + hidden hitbox layer
  const colors = ["#e63946", "#f4a261", "#2a9d8f", "#457b9d", "#9b5de5"];
  for (let f = 0; f < 5; f++) {
    await callTool("draw_rect", { x: 4 + (f % 3), y: 4, width: 8, height: 10, color: colors[f], frame: f });
    await callTool("draw_rect", { x: 6 + (f % 3), y: 2, width: 4, height: 3, color: "#f1faee", frame: f });
  }
  await callTool("add_layer", { name: "markers" });
  await callTool("draw_rect", { x: 6, y: 12, width: 4, height: 2, color: "#ff00ff", layer: "markers", frame: 0 });
  await callTool("set_layer_visibility", { layer: "markers", visible: false });

  const sfRes = await callTool("export_godot_spriteframes", {
    target_dir: charsDir,
    sprite_name: "knight",
    one_shot_tags: ["walk"],
    scale: 2,
  });
  assert.ok(sfRes.text.includes("Combined Atlas"), sfRes.text);
  const sheetPng = path.join(charsDir, "knight.png");
  const sfTres = path.join(charsDir, "knight.tres");
  assert.ok(fs.existsSync(sheetPng), "Combined spritesheet knight.png must exist");
  assert.ok(fs.existsSync(sfTres), "knight.tres must exist");
  // Verify NO individual frame PNGs were cluttered into charsDir
  const pngFiles = fs.readdirSync(charsDir).filter((f) => f.endsWith(".png"));
  assert.equal(pngFiles.length, 1, `Default mode='atlas' must emit exactly ONE combined PNG, found: ${pngFiles}`);

  const tresText = fs.readFileSync(sfTres, "utf-8");
  assert.ok(tresText.includes('path="res://assets/characters/knight.png"'), `Expected auto-resolved res:// path:\n${tresText}`);
  assert.ok(tresText.includes('[sub_resource type="AtlasTexture"'), "Must use AtlasTexture sub-resources");
  assert.ok(tresText.includes('region = Rect2(0, 0, 32, 32)'), "Row 0 Col 0 should be 32x32 (scale=2)");
  assert.ok(tresText.includes('region = Rect2(32, 0, 32, 32)'), "Row 0 Col 1 should sit side-by-side at x=32");
  assert.ok(tresText.includes('region = Rect2(0, 32, 32, 32)'), "Row 1 (walk tag) should start at y=32");
  assert.ok(tresText.includes('"duration": 1.50'), "Must preserve frame 1 duration=1.50");
  assert.ok(tresText.includes('"name": &"idle"') && tresText.includes('"name": &"walk"'), "Must export both idle and walk tags");
  assert.ok(tresText.includes('"speed": 10.0'), "Must use project FPS=10.0");
  assert.ok(tresText.includes('"loop": false'), "one_shot_tags=['walk'] must set loop=false on walk");

  // Copy combined spritesheet PNG into VISUAL_OUT_DIR for visual inspection
  fs.copyFileSync(sheetPng, path.join(VISUAL_OUT_DIR, "09_godot_spriteframes_atlas.png"));

  // 4B. export_aseprite_json with grid + scale + extrude + meta.layers + markers_layer -> meta.slices
  const aseRes = await callTool("export_aseprite_json", {
    target_dir: aseDir,
    base_name: "knight_ase",
    columns: 3,
    scale: 2,
    padding: 2,
    extrude: 1,
    markers_layer: "markers",
  });
  assert.ok(aseRes.text.includes("Slices: 1"), aseRes.text);
  const aseJson = JSON.parse(fs.readFileSync(path.join(aseDir, "knight_ase.json"), "utf-8"));
  assert.equal(aseJson.meta.layers.length, 1, "meta.layers must exclude markers_layer and list visual art layer");
  assert.equal(aseJson.meta.slices.length, 1, "meta.slices must emit marker slice");
  assert.equal(aseJson.meta.slices[0].keys[0].bounds.w, 8, "Slice width 4px * scale 2 = 8px");
  assert.ok(Object.keys(aseJson.frames).includes("knight_ase_0000"), "Aseprite frame keys must be zero-padded");
  assert.ok(aseJson.meta.frameTags[0].color.startsWith("#"), "Aseprite frameTag color must have '#' prefix");

  // 4C. export_godot_tileset with extrude_margin=1, skip_empty=true, collision_layer
  await callTool("create_tileset_canvas", { tile_size: 16, columns: 2, rows: 2, name: "dungeon" });
  // Paint only 2 of the 4 tiles (leave (1,0) and (1,1) empty)
  await callTool("draw_rect", { x: 0, y: 0, width: 16, height: 16, color: "#4a6741" });
  await callTool("draw_rect", { x: 0, y: 16, width: 16, height: 16, color: "#6b4423" });
  await callTool("add_layer", { name: "collision" });
  await callTool("draw_rect", { x: 0, y: 16, width: 16, height: 16, color: "#ff0000", layer: "collision" });
  await callTool("set_layer_visibility", { layer: "collision", visible: false });

  const tsRes = await callTool("export_godot_tileset", {
    target_dir: tilesDir,
    tileset_name: "dungeon",
    tile_size: 16,
    extrude_margin: 1,
    skip_empty: true,
    collision_layer: "collision",
  });
  assert.ok(tsRes.text.includes("2 non-empty/collider tile(s)"), tsRes.text);
  const tsTres = fs.readFileSync(path.join(tilesDir, "dungeon.tres"), "utf-8");
  assert.ok(tsTres.includes('path="res://assets/tilesets/dungeon.png"'), tsTres);
  assert.ok(tsTres.includes("margins = Vector2i(1, 1)"), tsTres);
  assert.ok(tsTres.includes("separation = Vector2i(2, 2)"), tsTres);
  assert.ok(tsTres.includes("physics_layer_0/polygon_0/points = PackedVector2Array(-8, -8, 8, -8, 8, 8, -8, 8)"), tsTres);
  assert.ok(!tsTres.includes("1:0/0 = 0"), "skip_empty=true must skip empty tile (1,0)");

  // 4D. batch_commands with v3.0 tools + compact returned data summaries
  const batchRes = await callTool("batch_commands", {
    operations: [
      { tool: "create_canvas", params: { width: 24, height: 24, name: "v3_batch" } },
      { tool: "draw_9slice", params: { x: 2, y: 2, width: 20, height: 14, border_color: "#111111", fill_color: "#445588" } },
      { tool: "align_cel", params: { horizontal: "center", vertical: "center" } },
      { tool: "audit_pixel_art", params: {} },
    ],
  });
  assert.ok(batchRes.text.includes("4/4 operations (4 succeeded"), batchRes.text);
  assert.ok(batchRes.text.includes('"pixels_drawn"'), `Batch output should include compact per-op data summary:\n${batchRes.text}`);
  assert.ok(batchRes.text.includes('"status"'), `Batch output should include audit status:\n${batchRes.text}`);

  console.log("  ✅ Phase 4 Exporters & Batch passed");
}

async function testPhase5AuditRegressions() {
  console.log("[5/6] Testing v0.3.1 Audit Remediation Regressions...");

  // 5A. Bridge resilience against JSON {"params": null} and {"tool": null}
  const bridgeUrl = process.env.PIXELORAMA_MCP_URL || "http://127.0.0.1:7373";
  const nullResp = await fetch(`${bridgeUrl}/command`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tool: "get_canvas_info", params: null }),
  });
  const nullJson = await nullResp.json();
  assert.equal(nullJson.success, true, '{"params": null} must coerce to {} cleanly instead of crashing server thread');
  const badToolResp = await fetch(`${bridgeUrl}/command`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tool: null, params: "bad" }),
  });
  const badToolJson = await badToolResp.json();
  assert.equal(badToolJson.success, false, '{"tool": null} must return error cleanly instead of crashing server thread');
  const pingAfterNull = await sendCommand("get_canvas_info", {});
  assert.equal(pingAfterNull.success, true, "Bridge must remain responsive after malformed null payloads");

  // 5B. set_tile_mode & set_symmetry_guide real Pixelorama API bindings
  await callTool("create_canvas", { width: 16, height: 16, name: "v31_guides" });
  const tileModeRes = await sendCommand("set_tile_mode", { mode: "both" });
  assert.equal(tileModeRes.success, true, `set_tile_mode failed: ${tileModeRes.error}`);
  await sendCommand("set_tile_mode", { mode: "off" });
  const symRes = await sendCommand("set_symmetry_guide", { horizontal: true, vertical: true, x_pos: 8, y_pos: 8, xy: true });
  assert.equal(symRes.success, true, `set_symmetry_guide failed: ${symRes.error}`);
  await sendCommand("set_symmetry_guide", { horizontal: false, vertical: false, xy: false, x_minus_y: false });

  // 5C. Non-square rotate_cel(90) without clipping & clean_edge clockwise sign
  await callTool("create_canvas", { width: 24, height: 12, name: "v31_nonsquare_rot" });
  await callTool("draw_rect", { x: 10, y: 2, width: 4, height: 8, color: "#ff5500", filled: true });
  const rot90 = await callTool("rotate_cel", { angle: 90, algorithm: "nearest" });
  assert.ok(rot90.text.includes("Rotated"), rot90.text);
  const rotInfo = await sendCommand("validate_sprite", {});
  assert.equal(rotInfo.data.non_transparent_pixels, 32, `Non-square 90° rotation must preserve all 32 pixels, got ${rotInfo.data.non_transparent_pixels}`);
  const capRot = await callTool("capture_canvas_image", { scale: 6, background: "checker", show_grid: true });
  saveImagePart(capRot.images[0], "10_nonsquare_rot90.png");

  // 5D. GroupLayer insert/cycle protection, merge_layers(src < dst), and layer.locked guard
  await callTool("create_canvas", { width: 16, height: 16, name: "v31_layers" });
  await callTool("create_layer_group", { name: "OuterGroup" });
  await callTool("create_layer_group", { name: "InnerGroup" });
  await callTool("set_layer_parent", { layer: "InnerGroup", parent: "OuterGroup" });
  // Cycle must be rejected!
  const cycleRes = await sendCommand("set_layer_parent", { layer: "OuterGroup", parent: "InnerGroup" });
  assert.equal(cycleRes.success, false, "Ancestor->descendant cycle in set_layer_parent must be rejected");
  // Add layer above OuterGroup must NOT rename OuterGroup
  await callTool("add_layer", { name: "TopArt", above_layer: "OuterGroup" });
  const layersCheck = await sendCommand("get_layers", {});
  assert.ok(layersCheck.data.layers.some((l) => l.name === "OuterGroup"), "OuterGroup must not be renamed by add_layer");
  assert.ok(layersCheck.data.layers.some((l) => l.name === "TopArt"), "TopArt must exist");

  // Lock enforcement: locked layer rejects draw_pixel, unlocked accepts it
  await callTool("set_layer_locked", { layer: "TopArt", locked: true });
  const lockedDraw = await sendCommand("draw_pixel", { x: 2, y: 2, color: "#00ff00", layer: "TopArt" });
  assert.equal(lockedDraw.success, false, "draw_pixel must be rejected on a locked layer");
  await callTool("set_layer_locked", { layer: "TopArt", locked: false });
  const unlockedDraw = await sendCommand("draw_pixel", { x: 2, y: 2, color: "#00ff00", layer: "TopArt" });
  assert.equal(unlockedDraw.success, true, "draw_pixel must succeed after unlocking layer");

  // merge_layers(src < dst): verify returned merged_into matches target's final index!
  await callTool("create_canvas", { width: 16, height: 16, name: "v31_merge_order" });
  await callTool("add_layer", { name: "UpperTarget" });
  await callTool("draw_pixel", { x: 1, y: 1, color: "#ff0000", layer: 0 });
  await callTool("draw_pixel", { x: 2, y: 2, color: "#0000ff", layer: "UpperTarget" });
  const mergeUp = await sendCommand("merge_layers", { source_index: 0, target_index: "UpperTarget" });
  assert.equal(mergeUp.success, true, mergeUp.error);
  assert.equal(mergeUp.data.merged_into, 0, "When src(0) < dst(1), dst shifts down to final index 0");

  // 5E. eval_gdscript dotted chain (.get_image().set_pixel) & multi-frame compact cel expansion
  await callTool("create_canvas", { width: 16, height: 16, name: "v31_eval_dotted" });
  await callTool("add_frame", { count: 1 });
  const dottedEval = await callTool("eval_gdscript", {
    all_frames: true,
    code: `
func run(api, img: Image, project, params: Dictionary):
\tvar fi: int = int(params["frame_index"])
\tvar cel = project.frames[fi].cels[0]
\tvar cimg: Image = cel.get_image()
\tcimg.set_pixel(4 + fi * 2, 4, Color.html("#ff00aa"))
\treturn null
`,
  });
  assert.ok(dottedEval.text.includes("executed across 2 frame(s)"), dottedEval.text);
  const f1Dot = await sendCommand("get_pixel", { x: 6, y: 4, frame: 1 });
  assert.equal(f1Dot.data.color.toLowerCase().slice(0, 7), "#ff00aa", "Direct cel.get_image().set_pixel in multi-frame eval_gdscript must expand & commit compact cels");

  // 5F. QA Precision: 1px diagonals & Bayer 25% preserved, left/right jaggies caught, 90° box corner clean, flat shading zero-bias
  await callTool("create_canvas", { width: 24, height: 24, name: "v31_qa_precision" });
  await callTool("eval_gdscript", {
    code: `
func run(api, img: Image, project, params: Dictionary):
\t# Clean 1px diagonal stroke (must have 0 interior color orphans!)
\tfor i in range(6):
\t\timg.set_pixel(2 + i, 2 + i, Color.html("#ffffff"))
\t# Clean 90-degree outlined box (must have 0 L-doubles!)
\tvar bcol := Color.html("#1a1c2c")
\tvar fcol := Color.html("#5a90d0")
\tfor y in range(10, 20):
\t\tfor x in range(10, 20):
\t\t\tif x == 10 or x == 19 or y == 10 or y == 19:
\t\t\t\timg.set_pixel(x, y, bcol)
\t\t\telse:
\t\t\t\timg.set_pixel(x, y, fcol)
\t# Bayer 25% 2-step dither dots inside box (must NOT count as interior orphans!)
\tfor y in range(12, 18, 2):
\t\tfor x in range(12, 18, 2):
\t\t\timg.set_pixel(x, y, Color.html("#8ec5ff"))
\treturn img
`,
  });
  const precAudit = await sendCommand("audit_pixel_art", {});
  assert.equal(precAudit.data.primary_frame.orphans.interior_color_orphans, 0, "1px diagonals + Bayer 25% lattice must produce 0 interior color orphans");
  assert.equal(precAudit.data.primary_frame.jaggies.l_double_count, 0, "Clean 90-degree box corners must produce 0 L-double false positives");

  // Multi-frame audit_pixel_art: clean Frame 0, defective Frame 2 -> primary_frame must be Frame 2 + multi-frame overlay sheet!
  await callTool("create_canvas", { width: 16, height: 16, name: "v31_mf_audit" });
  await callTool("add_frame", { count: 2 });
  await callTool("draw_rect", { x: 4, y: 4, width: 8, height: 8, color: "#3b5dc9", frame: 0 });
  await callTool("draw_rect", { x: 4, y: 4, width: 8, height: 8, color: "#3b5dc9", frame: 1 });
  await callTool("draw_rect", { x: 4, y: 4, width: 8, height: 8, color: "#3b5dc9", frame: 2 });
  await callTool("draw_pixel", { x: 0, y: 0, color: "#ff0000", frame: 2 }); // stray ONLY on Frame 2!
  const mfAuditTool = await callTool("audit_pixel_art", { all_frames: true, is_loop: false, return_overlay_image: true, overlay_scale: 4 });
  assert.ok(mfAuditTool.text.includes("Worst Frame (Frame 2)"), `Expected worst frame = Frame 2:\n${mfAuditTool.text}`);
  assert.ok(mfAuditTool.text.includes("[Frame 2]"), `Expected [Frame 2] tag in findings:\n${mfAuditTool.text}`);
  assert.equal(mfAuditTool.images.length, 1, "Multi-frame audit must return defect overlay contact sheet PNG");
  saveImagePart(mfAuditTool.images[0], "11_multiframe_defect_overlay.png");

  // 5G. check_seamless_tile(axis="both", fix_seams=true) 4-corner consensus leaves 0 H and 0 V errors!
  await callTool("create_canvas", { width: 16, height: 16, name: "v31_tile_4corner" });
  await callTool("draw_rect", { x: 0, y: 0, width: 8, height: 8, color: "#2d7a2d", filled: true });
  await callTool("draw_rect", { x: 8, y: 0, width: 8, height: 8, color: "#d82800", filled: true });
  await callTool("draw_rect", { x: 0, y: 8, width: 8, height: 8, color: "#2040a0", filled: true });
  await callTool("draw_rect", { x: 8, y: 8, width: 8, height: 8, color: "#e0b020", filled: true });
  const fixBoth = await sendCommand("check_seamless_tile", { axis: "both", strict_match: true, fix_seams: true });
  assert.equal(fixBoth.success, true, fixBoth.error);
  assert.equal(fixBoth.data.is_seamless, true, "2D fix_seams with 4-corner consensus must verify is_seamless=true");
  assert.equal(fixBoth.data.horizontal_seam_errors, 0, "Post-fix horizontal seam errors must be 0");
  assert.equal(fixBoth.data.vertical_seam_errors, 0, "Post-fix vertical seam errors must be 0");
  const capSeamless = await callTool("capture_canvas_image", { mode: "tile_preview", tile_repeat_x: 3, tile_repeat_y: 3, scale: 3 });
  saveImagePart(capSeamless.images[0], "12_seamless_4corner_fixed.png");

  // 5H. Exporters: mode="frames"+tag, extrude=1 atlas, visible markers/collision exclusion & collider-only tile
  const regDir = path.join(VISUAL_OUT_DIR, "v31_regressions");
  fs.mkdirSync(regDir, { recursive: true });
  await callTool("create_canvas", { width: 16, height: 16, name: "../evil_name" });
  await callTool("add_frame", { count: 2 });
  await callTool("add_animation_tag", { name: "walk", from_frame: 1, to_frame: 2 });
  await callTool("draw_rect", { x: 4, y: 4, width: 8, height: 8, color: "#33aa55", frame: 0 });
  await callTool("draw_rect", { x: 5, y: 4, width: 8, height: 8, color: "#33aa55", frame: 1 });
  await callTool("draw_rect", { x: 6, y: 4, width: 8, height: 8, color: "#33aa55", frame: 2 });
  await callTool("add_layer", { name: "visible_markers" });
  await callTool("draw_rect", { x: 0, y: 0, width: 4, height: 4, color: "#ff00ff", layer: "visible_markers", frame: 0 });
  // Intentionally leave visible_markers VISIBLE to prove export_aseprite_json auto-excludes it!
  const aseSafe = await callTool("export_aseprite_json", { target_dir: regDir, markers_layer: "visible_markers" });
  assert.ok(aseSafe.text.includes("Slices: 1"), aseSafe.text);
  assert.ok(!fs.existsSync(path.join(path.dirname(regDir), "evil_name.json")), "Must NEVER escape target_dir via project.name");
  // Also verify GDScript defense-in-depth sanitizer on raw bridge call with traversal base_name
  const rawTraversal = await sendCommand("export_aseprite_json", { target_dir: regDir, base_name: "../evil_direct", markers_layer: "visible_markers" });
  assert.equal(rawTraversal.success, true, rawTraversal.error);
  assert.ok(fs.existsSync(path.join(regDir, "evil_direct.json")), "GDScript sanitizer must confine '../evil_direct' inside target_dir");
  assert.ok(!fs.existsSync(path.join(path.dirname(regDir), "evil_direct.json")), "GDScript sanitizer must NEVER write outside target_dir");

  const framesTagRes = await callTool("export_godot_spriteframes", {
    target_dir: regDir,
    sprite_name: "hero_frames",
    mode: "frames",
    tag: "walk",
    one_shot_tags: ["walk"],
  });
  assert.ok(framesTagRes.text.includes("2 PNGs"), `mode='frames' + tag='walk' must succeed and export 2 PNGs:\n${framesTagRes.text}`);
  assert.ok(framesTagRes.text.includes('"walk"'), framesTagRes.text);

  // Visible collision_layer excluded + collider-only tile retained under skip_empty=true
  await callTool("create_tileset_canvas", { tile_size: 16, columns: 2, rows: 1, name: "v31_ts" });
  await callTool("draw_rect", { x: 0, y: 0, width: 16, height: 16, color: "#226622" }); // tile (0,0) visual
  await callTool("add_layer", { name: "col_vis" });
  await callTool("draw_rect", { x: 16, y: 0, width: 16, height: 16, color: "#ff0000", layer: "col_vis" }); // tile (1,0) collider-only, VISIBLE!
  const tsVis = await callTool("export_godot_tileset", {
    target_dir: regDir,
    tileset_name: "vis_col_ts",
    tile_size: 16,
    skip_empty: true,
    collision_layer: "col_vis",
  });
  assert.ok(tsVis.text.includes("2 non-empty/collider tile(s)"), `Collider-only tile (1,0) must be retained:\n${tsVis.text}`);

  console.log("  ✅ Phase 5 v0.3.1 Audit Remediation Regressions passed");
}

async function main() {
  console.log("=== Running pix-MCP v3.0 / v3.1 Craft, QA & Exporters Integration Suite ===\n");
  await testPhase1CompositorAndP0Fixes();
  await testPhase2QAAndVisualDiagnostics();
  await testPhase3CraftAndLayerPrimitives();
  await testPhase4ExportersAndBatch();
  await testPhase5AuditRegressions();
  console.log(`\n[6/6] Visual QA PNGs saved to: ${VISUAL_OUT_DIR}`);
  console.log("\n🎉 ALL v3.0 / v3.1 CRAFT, QA & EXPORTER SUITES PASSED!");
}

main().catch((err) => {
  console.error("\n❌ v3.0 Integration Suite Failed:", err);
  process.exit(1);
});
