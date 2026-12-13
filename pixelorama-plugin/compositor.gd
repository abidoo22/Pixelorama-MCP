## pix-MCP WYSIWYG Compositor
## Ensures 100% parity between Pixelorama's live viewport and all MCP captures,
## exports, validations, and layer merges — including all 23 BaseLayer.BlendModes,
## clipping_mask, GroupLayer blending, and LayerEffects.
extends RefCounted

const HCV_EPSILON: float = 1e-10
const HSL_EPSILON: float = 1e-10

const BLEND_MODE_NAMES: Dictionary = {
	-2: "pass_through",
	0: "normal",
	1: "erase",
	2: "darken",
	3: "multiply",
	4: "color_burn",
	5: "linear_burn",
	6: "lighten",
	7: "screen",
	8: "color_dodge",
	9: "add",
	10: "overlay",
	11: "soft_light",
	12: "hard_light",
	13: "difference",
	14: "exclusion",
	15: "subtract",
	16: "divide",
	17: "hue",
	18: "saturation",
	19: "color",
	20: "luminosity",
	21: "intersection",
	22: "match_colors",
}

const NAME_TO_BLEND_MODE: Dictionary = {
	"pass_through": -2,
	"passthrough": -2,
	"normal": 0,
	"erase": 1,
	"darken": 2,
	"multiply": 3,
	"color_burn": 4,
	"colorburn": 4,
	"linear_burn": 5,
	"linearburn": 5,
	"lighten": 6,
	"screen": 7,
	"color_dodge": 8,
	"colordodge": 8,
	"add": 9,
	"linear_dodge": 9,
	"lineardodge": 9,
	"overlay": 10,
	"soft_light": 11,
	"softlight": 11,
	"hard_light": 12,
	"hardlight": 12,
	"difference": 13,
	"exclusion": 14,
	"subtract": 15,
	"divide": 16,
	"hue": 17,
	"saturation": 18,
	"color": 19,
	"luminosity": 20,
	"intersection": 21,
	"match_colors": 22,
	"matchcolors": 22,
}


static func resolve_blend_mode(raw) -> int:
	if typeof(raw) == TYPE_INT or typeof(raw) == TYPE_FLOAT:
		var m := int(raw)
		if BLEND_MODE_NAMES.has(m):
			return m
		return -999
	if typeof(raw) == TYPE_STRING:
		var s: String = str(raw).strip_edges().to_lower().replace(" ", "_").replace("-", "_")
		if NAME_TO_BLEND_MODE.has(s):
			return int(NAME_TO_BLEND_MODE[s])
		if s.is_valid_int():
			var m2 := int(s)
			if BLEND_MODE_NAMES.has(m2):
				return m2
	return -999


static func blend_mode_name(mode_int: int) -> String:
	return str(BLEND_MODE_NAMES.get(mode_int, "normal"))


static func _hue_to_rgb(hue: float) -> Vector3:
	var r := absf(hue * 6.0 - 3.0) - 1.0
	var g := 2.0 - absf(hue * 6.0 - 2.0)
	var b := 2.0 - absf(hue * 6.0 - 4.0)
	return Vector3(clampf(r, 0.0, 1.0), clampf(g, 0.0, 1.0), clampf(b, 0.0, 1.0))


static func _hsl_to_rgb(hsl: Vector3) -> Vector3:
	var rgb := _hue_to_rgb(hsl.x)
	var c := (1.0 - absf(2.0 * hsl.z - 1.0)) * hsl.y
	return Vector3(
		(rgb.x - 0.5) * c + hsl.z,
		(rgb.y - 0.5) * c + hsl.z,
		(rgb.z - 0.5) * c + hsl.z
	)


static func _rgb_to_hcv(rgb: Vector3) -> Vector3:
	var p := Vector4(rgb.z, rgb.y, -1.0, 2.0 / 3.0) if rgb.y < rgb.z else Vector4(rgb.y, rgb.z, 0.0, -1.0 / 3.0)
	var q := Vector4(p.x, p.y, p.w, rgb.x) if rgb.x < p.x else Vector4(rgb.x, p.y, p.z, p.x)
	var c := q.x - minf(q.w, q.y)
	var h := absf((q.w - q.y) / (6.0 * c + HCV_EPSILON) + q.z)
	return Vector3(h, c, q.x)


static func _rgb_to_hsl(rgb: Vector3) -> Vector3:
	var hcv := _rgb_to_hcv(rgb)
	var l := hcv.z - hcv.y * 0.5
	var s := hcv.y / (1.0 - absf(l * 2.0 - 1.0) + HSL_EPSILON)
	return Vector3(hcv.x, s, l)


static func _safe_div(num: float, den: float) -> float:
	if absf(den) <= 1e-6:
		if absf(num) <= 1e-6:
			return 0.0
		return 1.0 if num > 0.0 else 0.0
	return num / den


static func _overlay_ch(prev_c: float, cur_c: float) -> float:
	if prev_c < 0.5:
		return 2.0 * prev_c * cur_c
	return 1.0 - 2.0 * (1.0 - cur_c) * (1.0 - prev_c)


static func _soft_light_ch(prev_c: float, cur_c: float) -> float:
	if prev_c < 0.5:
		return 2.0 * prev_c * cur_c + prev_c * prev_c * (1.0 - 2.0 * cur_c)
	return sqrt(maxf(prev_c, 0.0)) * (2.0 * cur_c - 1.0) + (2.0 * prev_c) * (1.0 - cur_c)


static func _hard_light_ch(prev_c: float, cur_c: float) -> float:
	if cur_c < 0.5:
		return 2.0 * prev_c * cur_c
	return 1.0 - 2.0 * (1.0 - cur_c) * (1.0 - prev_c)


## Exact CPU port of Pixelorama's BlendLayers.gdshader::blend()
static func blend_pixel(blend_type: int, current_color: Color, prev_color: Color, opacity: float) -> Color:
	var cur := Color(current_color.r, current_color.g, current_color.b, current_color.a * opacity)
	var prev := prev_color

	if cur.a <= 0.001:
		if (blend_type != 21 and blend_type != 22) or opacity <= 0.001:
			return prev

	var res := Color(cur.r, cur.g, cur.b, prev.a)
	var should_blend_alpha := true

	match blend_type:
		1:  # Erase
			res = prev
			res.a -= cur.a
			cur.a = 0.0
			should_blend_alpha = false
		2:  # Darken
			res.r = minf(prev.r, cur.r)
			res.g = minf(prev.g, cur.g)
			res.b = minf(prev.b, cur.b)
		3:  # Multiply
			res.r = prev.r * cur.r
			res.g = prev.g * cur.g
			res.b = prev.b * cur.b
		4:  # Color burn
			res.r = 1.0 - _safe_div(1.0 - prev.r, cur.r)
			res.g = 1.0 - _safe_div(1.0 - prev.g, cur.g)
			res.b = 1.0 - _safe_div(1.0 - prev.b, cur.b)
		5:  # Linear burn
			res.r = prev.r + cur.r - 1.0
			res.g = prev.g + cur.g - 1.0
			res.b = prev.b + cur.b - 1.0
		6:  # Lighten
			res.r = maxf(prev.r, cur.r)
			res.g = maxf(prev.g, cur.g)
			res.b = maxf(prev.b, cur.b)
		7:  # Screen
			res.r = 1.0 - (1.0 - prev.r) * (1.0 - cur.r)
			res.g = 1.0 - (1.0 - prev.g) * (1.0 - cur.g)
			res.b = 1.0 - (1.0 - prev.b) * (1.0 - cur.b)
		8:  # Color dodge
			res.r = _safe_div(prev.r, 1.0 - cur.r)
			res.g = _safe_div(prev.g, 1.0 - cur.g)
			res.b = _safe_div(prev.b, 1.0 - cur.b)
		9:  # Add (linear dodge)
			res.r = prev.r + cur.r
			res.g = prev.g + cur.g
			res.b = prev.b + cur.b
		10:  # Overlay
			res.r = _overlay_ch(prev.r, cur.r)
			res.g = _overlay_ch(prev.g, cur.g)
			res.b = _overlay_ch(prev.b, cur.b)
		11:  # Soft light
			res.r = _soft_light_ch(prev.r, cur.r)
			res.g = _soft_light_ch(prev.g, cur.g)
			res.b = _soft_light_ch(prev.b, cur.b)
		12:  # Hard light
			res.r = _hard_light_ch(prev.r, cur.r)
			res.g = _hard_light_ch(prev.g, cur.g)
			res.b = _hard_light_ch(prev.b, cur.b)
		13:  # Difference
			res.r = absf(prev.r - cur.r)
			res.g = absf(prev.g - cur.g)
			res.b = absf(prev.b - cur.b)
		14:  # Exclusion
			res.r = prev.r + cur.r - 2.0 * prev.r * cur.r
			res.g = prev.g + cur.g - 2.0 * prev.g * cur.g
			res.b = prev.b + cur.b - 2.0 * prev.b * cur.b
		15:  # Subtract
			res.r = prev.r - cur.r
			res.g = prev.g - cur.g
			res.b = prev.b - cur.b
		16:  # Divide
			res.r = _safe_div(prev.r, cur.r)
			res.g = _safe_div(prev.g, cur.g)
			res.b = _safe_div(prev.b, cur.b)
		17:  # Hue
			var c_hsl := _rgb_to_hsl(Vector3(cur.r, cur.g, cur.b))
			var p_hsl := _rgb_to_hsl(Vector3(prev.r, prev.g, prev.b))
			var out_rgb := _hsl_to_rgb(Vector3(c_hsl.x, p_hsl.y, p_hsl.z))
			res.r = out_rgb.x
			res.g = out_rgb.y
			res.b = out_rgb.z
		18:  # Saturation
			var c_hsl := _rgb_to_hsl(Vector3(cur.r, cur.g, cur.b))
			var p_hsl := _rgb_to_hsl(Vector3(prev.r, prev.g, prev.b))
			var out_rgb := _hsl_to_rgb(Vector3(p_hsl.x, c_hsl.y, p_hsl.z))
			res.r = out_rgb.x
			res.g = out_rgb.y
			res.b = out_rgb.z
		19:  # Color
			var c_hsl := _rgb_to_hsl(Vector3(cur.r, cur.g, cur.b))
			var p_hsl := _rgb_to_hsl(Vector3(prev.r, prev.g, prev.b))
			var out_rgb := _hsl_to_rgb(Vector3(c_hsl.x, c_hsl.y, p_hsl.z))
			res.r = out_rgb.x
			res.g = out_rgb.y
			res.b = out_rgb.z
		20:  # Luminosity
			var c_hsl := _rgb_to_hsl(Vector3(cur.r, cur.g, cur.b))
			var p_hsl := _rgb_to_hsl(Vector3(prev.r, prev.g, prev.b))
			var out_rgb := _hsl_to_rgb(Vector3(p_hsl.x, p_hsl.y, c_hsl.z))
			res.r = out_rgb.x
			res.g = out_rgb.y
			res.b = out_rgb.z
		21:  # Intersection
			res.r = cur.r
			res.g = cur.g
			res.b = cur.b
			if cur.a * prev.a <= 0.001:
				cur.a = 0.0
				prev.a = 0.0
		22:  # Match colors
			res = cur
			var similar := (
				absf(cur.r - prev.r) <= 0.001
				and absf(cur.g - prev.g) <= 0.001
				and absf(cur.b - prev.b) <= 0.001
				and absf(cur.a - prev.a) <= 0.001
			)
			if not similar:
				prev.a = 0.0
				cur = Color(0.0, 0.0, 0.0, 0.0)
			should_blend_alpha = false
		_:  # Normal (0) or pass_through (-2)
			res.r = cur.r
			res.g = cur.g
			res.b = cur.b

	res.r = lerpf(prev.r, res.r, cur.a)
	res.g = lerpf(prev.g, res.g, cur.a)
	res.b = lerpf(prev.b, res.b, cur.a)
	if should_blend_alpha:
		res.a = prev.a * (1.0 - cur.a) + cur.a

	res.r = clampf(res.r, 0.0, 1.0)
	res.g = clampf(res.g, 0.0, 1.0)
	res.b = clampf(res.b, 0.0, 1.0)
	res.a = clampf(res.a, 0.0, 1.0)

	# Show blended result proportional to how much previous color had alpha there.
	return Color(
		lerpf(cur.r, res.r, prev.a),
		lerpf(cur.g, res.g, prev.a),
		lerpf(cur.b, res.b, prev.a),
		lerpf(cur.a, res.a, prev.a)
	)


static func _cel_to_canvas_image(cel, project) -> Image:
	var w := int(project.size.x)
	var h := int(project.size.y)
	var out := Image.create_empty(w, h, false, Image.FORMAT_RGBA8)
	if cel == null or not cel.has_method("get_image"):
		return out
	var raw_img: Image = cel.get_image()
	if raw_img == null or raw_img.is_empty():
		return out
	var cel_offset := Vector2i.ZERO
	if "offset" in cel:
		cel_offset = Vector2i(cel.offset)
	elif cel.has_method("get_offset"):
		cel_offset = Vector2i(cel.get_offset())
	if raw_img.get_width() == w and raw_img.get_height() == h and cel_offset == Vector2i.ZERO:
		if raw_img.get_format() == Image.FORMAT_RGBA8:
			return raw_img.duplicate()
		var conv: Image = raw_img.duplicate()
		conv.convert(Image.FORMAT_RGBA8)
		return conv
	var src := raw_img
	if src.get_format() != Image.FORMAT_RGBA8:
		src = src.duplicate()
		src.convert(Image.FORMAT_RGBA8)
	var src_rect := Rect2i(Vector2i.ZERO, src.get_size())
	var dst_pos := cel_offset
	if dst_pos.x < 0:
		src_rect.position.x -= dst_pos.x
		src_rect.size.x += dst_pos.x
		dst_pos.x = 0
	if dst_pos.y < 0:
		src_rect.position.y -= dst_pos.y
		src_rect.size.y += dst_pos.y
		dst_pos.y = 0
	src_rect.size.x = mini(src_rect.size.x, w - dst_pos.x)
	src_rect.size.y = mini(src_rect.size.y, h - dst_pos.y)
	if src_rect.size.x > 0 and src_rect.size.y > 0:
		out.blit_rect(src, src_rect, dst_pos)
	return out


static func _get_cel_final_opacity(layer, cel) -> float:
	if cel != null and cel.has_method("get_final_opacity"):
		return clampf(float(cel.get_final_opacity(layer)), 0.0, 1.0)
	var op: float = float(layer.opacity) if "opacity" in layer else 1.0
	if cel != null and "opacity" in cel:
		op *= float(cel.opacity)
	return clampf(op, 0.0, 1.0)


static func _get_layer_image_for_frame(layer, cel, project) -> Image:
	var w := int(project.size.x)
	var h := int(project.size.y)
	if layer != null and layer.has_method("display_effects") and DisplayServer.get_name() != "headless":
		var eff_img: Image = layer.display_effects(cel)
		if eff_img != null and not eff_img.is_empty():
			if "use_cel_image_for_effects" in layer and layer.use_cel_image_for_effects and project.has_method("crop_image_to_project_size"):
				var cel_offset := Vector2i.ZERO
				if cel != null and "offset" in cel:
					cel_offset = Vector2i(cel.offset)
				eff_img = project.crop_image_to_project_size(eff_img, cel_offset)
			if eff_img.get_width() == w and eff_img.get_height() == h:
				if eff_img.get_format() != Image.FORMAT_RGBA8:
					eff_img = eff_img.duplicate()
					eff_img.convert(Image.FORMAT_RGBA8)
				return eff_img
	return _cel_to_canvas_image(cel, project)


## Blend top_img over base_img using exact Pixelorama BlendLayers shader math.
static func blend_two_images(
	base_img: Image,
	top_img: Image,
	blend_mode: int = 0,
	opacity: float = 1.0,
	clipping_mask: bool = false
) -> Image:
	var w := base_img.get_width()
	var h := base_img.get_height()
	var out := Image.create_empty(w, h, false, Image.FORMAT_RGBA8)
	out.copy_from(base_img)
	if out.get_format() != Image.FORMAT_RGBA8:
		out.convert(Image.FORMAT_RGBA8)

	var top_w := mini(w, top_img.get_width())
	var top_h := mini(h, top_img.get_height())
	for y in range(top_h):
		for x in range(top_w):
			var prev_c := out.get_pixel(x, y)
			var cur_c := top_img.get_pixel(x, y)
			if clipping_mask:
				cur_c.a *= prev_c.a
			var blended := blend_pixel(blend_mode, cur_c, prev_c, opacity)
			out.set_pixel(x, y, blended)
	return out


static func _is_group_layer(layer) -> bool:
	if layer == null:
		return false
	if layer.has_method("get_layer_type"):
		return int(layer.get_layer_type()) == 1
	return layer.get_class() == "GroupLayer"


## Recursively composites a GroupLayer's visible children on CPU (mirroring GroupLayer.blend_children).
static func _composite_group_cpu(group_layer, project, frame_idx: int, exclude_set: Dictionary = {}) -> Image:
	var w := int(project.size.x)
	var h := int(project.size.y)
	var out := Image.create_empty(w, h, false, Image.FORMAT_RGBA8)
	if group_layer == null or not group_layer.has_method("get_children"):
		return out
	var frame = project.frames[frame_idx]
	var direct_children: Array = group_layer.get_children(false)
	var child_entries: Array = []

	for child in direct_children:
		var c_idx: int = project.layers.find(child)
		if c_idx < 0 or c_idx >= frame.cels.size() or exclude_set.has(c_idx):
			continue
		if not bool(child.visible):
			continue
		var cel = frame.cels[c_idx]
		var is_grp := _is_group_layer(child)
		var bmode: int = int(child.blend_mode) if "blend_mode" in child else 0
		var cmask: bool = bool(child.clipping_mask) if "clipping_mask" in child else false
		var op: float = _get_cel_final_opacity(child, cel)
		var img: Image
		if is_grp:
			img = _composite_group_cpu(child, project, frame_idx, exclude_set)
			if bmode == -2:  # Pass-through nested group blends its rendered children as normal
				bmode = 0
		else:
			img = _cel_to_canvas_image(cel, project)
		child_entries.append({
			"img": img,
			"opacity": op,
			"blend_mode": bmode,
			"clipping_mask": cmask,
			"is_pass_through_group": is_grp and (int(child.blend_mode) == -2 if "blend_mode" in child else false),
		})

	if child_entries.is_empty():
		return out

	var first: Dictionary = child_entries[0]
	var first_img: Image = first["img"]
	var first_op: float = float(first["opacity"])
	if first_op > 0.001 and first_img != null:
		for y in range(h):
			for x in range(w):
				var c := first_img.get_pixel(x, y)
				c.a *= first_op
				out.set_pixel(x, y, c)

	for i in range(1, child_entries.size()):
		var meta: Dictionary = child_entries[i]
		var op: float = float(meta["opacity"])
		var bmode: int = int(meta["blend_mode"])
		var cmask: bool = bool(meta["clipping_mask"])
		if op <= 0.001 and bmode != 21 and bmode != 22:
			continue
		var cur_img: Image = meta["img"]
		if cur_img == null:
			continue
		var clip_base_img: Image = null
		if cmask:
			var clip_i := 0
			for k in range(i - 1, -1, -1):
				if not bool(child_entries[k]["clipping_mask"]) and not bool(child_entries[k]["is_pass_through_group"]):
					clip_i = k
					break
			clip_base_img = child_entries[clip_i]["img"]
		for y in range(h):
			for x in range(w):
				var prev_c := out.get_pixel(x, y)
				var cur_c := cur_img.get_pixel(x, y)
				if cmask and clip_base_img != null:
					cur_c.a *= clip_base_img.get_pixel(x, y).a
				out.set_pixel(x, y, blend_pixel(bmode, cur_c, prev_c, op))

	return out


## CPU compositor implementing all 23 BlendModes + clipping_mask + recursive GroupLayers.
static func composite_frame_cpu(project, frame_idx: int, exclude_set: Dictionary = {}) -> Image:
	var w := int(project.size.x)
	var h := int(project.size.y)
	var out := Image.create_empty(w, h, false, Image.FORMAT_RGBA8)
	if frame_idx < 0 or frame_idx >= project.frames.size():
		return out

	var frame = project.frames[frame_idx]
	var prev_ordered: Array[int] = project.ordered_layers.duplicate()
	project.order_layers(frame_idx)

	var layer_images: Array = []
	var layer_metas: Array = []

	for i in range(project.layers.size()):
		var layer_idx: int = project.ordered_layers[i] if i < project.ordered_layers.size() else i
		if layer_idx < 0 or layer_idx >= project.layers.size():
			continue
		if exclude_set.has(layer_idx):
			continue
		var layer = project.layers[layer_idx]
		if layer_idx >= frame.cels.size():
			continue
		var cel = frame.cels[layer_idx]
		var is_visible: bool = layer.is_visible_in_hierarchy() if layer.has_method("is_visible_in_hierarchy") else bool(layer.visible)
		var is_group: bool = _is_group_layer(layer)
		var is_group_blender: bool = layer.has_method("is_blender") and layer.is_blender()
		var blended_by_ancestor: bool = layer.has_method("is_blended_by_ancestor") and layer.is_blended_by_ancestor()
		var include: bool = is_visible and not blended_by_ancestor
		var bmode: int = int(layer.blend_mode) if "blend_mode" in layer else 0
		var is_pass_through_group: bool = is_group and not is_group_blender
		var img: Image = null
		if is_group_blender:
			if DisplayServer.get_name() != "headless" and exclude_set.is_empty() and layer.has_method("blend_children"):
				img = layer.blend_children(frame)
			else:
				img = _composite_group_cpu(layer, project, frame_idx, exclude_set)
		else:
			img = _cel_to_canvas_image(cel, project)
		var op: float = _get_cel_final_opacity(layer, cel) if include else 0.0
		var cmask: bool = bool(layer.clipping_mask) if "clipping_mask" in layer else false
		layer_images.append(img)
		layer_metas.append({
			"opacity": op,
			"blend_mode": bmode,
			"clipping_mask": cmask,
			"skip_as_clip_base": blended_by_ancestor or is_pass_through_group,
			"visible": include and not is_pass_through_group,
		})

	project.ordered_layers = prev_ordered

	if layer_images.is_empty():
		return out

	# Base layer (index 0)
	var first_meta: Dictionary = layer_metas[0]
	var first_img: Image = layer_images[0]
	var first_op: float = float(first_meta["opacity"])
	if bool(first_meta["visible"]) and first_op > 0.001 and first_img != null:
		for y in range(h):
			for x in range(w):
				var c := first_img.get_pixel(x, y)
				c.a *= first_op
				out.set_pixel(x, y, c)

	for i in range(1, layer_images.size()):
		var meta: Dictionary = layer_metas[i]
		var op: float = float(meta["opacity"])
		var bmode: int = int(meta["blend_mode"])
		var cmask: bool = bool(meta["clipping_mask"])
		if op <= 0.001 and bmode != 21 and bmode != 22:
			continue
		if not bool(meta["visible"]):
			continue
		var cur_img: Image = layer_images[i]
		if cur_img == null:
			continue

		var clip_base_img: Image = null
		if cmask:
			var clip_i := -1
			for k in range(i - 1, -1, -1):
				if not bool(layer_metas[k]["skip_as_clip_base"]) and not bool(layer_metas[k]["clipping_mask"]):
					clip_i = k
					break
			if clip_i >= 0:
				clip_base_img = layer_images[clip_i]

		for y in range(h):
			for x in range(w):
				var prev_c := out.get_pixel(x, y)
				var cur_c := cur_img.get_pixel(x, y)
				if cmask and clip_base_img != null:
					cur_c.a *= clip_base_img.get_pixel(x, y).a
				var res_c := blend_pixel(bmode, cur_c, prev_c, op)
				out.set_pixel(x, y, res_c)

	return out


## Primary WYSIWYG entry point used by capture, export, validation, and QA tools.
## Pass single_layer_idx >= 0 to isolate a single layer (including GroupLayers); pass -1 for full composite.
static func composite_frame(api: Node, project, frame_idx: int, single_layer_idx: int = -1, exclude_layers: Array = []) -> Image:
	var w := int(project.size.x)
	var h := int(project.size.y)
	var out := Image.create_empty(w, h, false, Image.FORMAT_RGBA8)
	if project == null or frame_idx < 0 or frame_idx >= project.frames.size():
		return out

	var frame = project.frames[frame_idx]

	# Single layer isolation (handles both PixelLayers and GroupLayers)
	if single_layer_idx >= 0:
		if single_layer_idx >= project.layers.size() or single_layer_idx >= frame.cels.size():
			return out
		var layer = project.layers[single_layer_idx]
		var cel = frame.cels[single_layer_idx]
		var img: Image
		if _is_group_layer(layer):
			if DisplayServer.get_name() != "headless" and layer.has_method("blend_children") and layer.has_method("is_blender") and layer.is_blender():
				img = layer.blend_children(frame)
			else:
				img = _composite_group_cpu(layer, project, frame_idx)
		else:
			img = _get_layer_image_for_frame(layer, cel, project)
		var op := _get_cel_final_opacity(layer, cel)
		if op < 0.999:
			for y in range(h):
				for x in range(w):
					var c := img.get_pixel(x, y)
					if c.a > 0.001:
						c.a *= op
						img.set_pixel(x, y, c)
		return img

	if project.layers.is_empty():
		return out

	var exclude_set := {}
	for ex in exclude_layers:
		exclude_set[int(ex)] = true

	# Use Pixelorama's native GPU shader compositor whenever running with a display server.
	if DisplayServer.get_name() != "headless" and api != null:
		var drawing_algos = api.general.get_drawing_algos()
		if drawing_algos != null and drawing_algos.has_method("blend_layers"):
			# Temporarily hide excluded utility layers (e.g. markers/collision) during GPU composite
			var saved_vis: Array = []
			for ex_idx in exclude_set.keys():
				var idx_i := int(ex_idx)
				if idx_i >= 0 and idx_i < project.layers.size() and bool(project.layers[idx_i].visible):
					saved_vis.append(idx_i)
					project.layers[idx_i].visible = false
			drawing_algos.blend_layers(out, frame, Vector2i.ZERO, project)
			for idx_i in saved_vis:
				project.layers[idx_i].visible = true
			return out

	# Headless or fallback: exact CPU port of BlendLayers.gdshader + recursive GroupLayers
	return composite_frame_cpu(project, frame_idx, exclude_set)
