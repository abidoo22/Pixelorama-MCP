## pix-MCP Pixel-Art QA Forensics & Diagnostic Vision Engine
## Provides perceptual OKLab color math, craft forensics (orphans, jaggies/L-doubles,
## banding, pillow-shading, near-duplicate leaks, animation drift), defect overlays,
## diagnostic capture modes, coordinate rulers, dual-scale rendering, and contact sheets.
extends RefCounted

# Compact 3x5 pixel bitmap font for crisp coordinate rulers and contact-sheet badges.
const MINI_FONT: Dictionary = {
	"0": [0b111, 0b101, 0b101, 0b101, 0b111],
	"1": [0b010, 0b110, 0b010, 0b010, 0b111],
	"2": [0b111, 0b001, 0b111, 0b100, 0b111],
	"3": [0b111, 0b001, 0b111, 0b001, 0b111],
	"4": [0b101, 0b101, 0b111, 0b001, 0b001],
	"5": [0b111, 0b100, 0b111, 0b001, 0b111],
	"6": [0b111, 0b100, 0b111, 0b101, 0b111],
	"7": [0b111, 0b001, 0b010, 0b010, 0b010],
	"8": [0b111, 0b101, 0b111, 0b101, 0b111],
	"9": [0b111, 0b101, 0b111, 0b001, 0b111],
	"A": [0b010, 0b101, 0b111, 0b101, 0b101],
	"B": [0b110, 0b101, 0b110, 0b101, 0b110],
	"C": [0b111, 0b100, 0b100, 0b100, 0b111],
	"D": [0b110, 0b101, 0b101, 0b101, 0b110],
	"E": [0b111, 0b100, 0b110, 0b100, 0b111],
	"F": [0b111, 0b100, 0b110, 0b100, 0b100],
	"G": [0b111, 0b100, 0b101, 0b101, 0b111],
	"H": [0b101, 0b101, 0b111, 0b101, 0b101],
	"I": [0b111, 0b010, 0b010, 0b010, 0b111],
	"J": [0b001, 0b001, 0b001, 0b101, 0b111],
	"K": [0b101, 0b101, 0b110, 0b101, 0b101],
	"L": [0b100, 0b100, 0b100, 0b100, 0b111],
	"M": [0b101, 0b111, 0b111, 0b101, 0b101],
	"N": [0b111, 0b101, 0b101, 0b101, 0b101],
	"O": [0b111, 0b101, 0b101, 0b101, 0b111],
	"P": [0b111, 0b101, 0b111, 0b100, 0b100],
	"Q": [0b111, 0b101, 0b101, 0b111, 0b001],
	"R": [0b110, 0b101, 0b110, 0b101, 0b101],
	"S": [0b111, 0b100, 0b111, 0b001, 0b111],
	"T": [0b111, 0b010, 0b010, 0b010, 0b010],
	"U": [0b101, 0b101, 0b101, 0b101, 0b111],
	"V": [0b101, 0b101, 0b101, 0b101, 0b010],
	"W": [0b101, 0b101, 0b111, 0b111, 0b101],
	"X": [0b101, 0b101, 0b010, 0b101, 0b101],
	"Y": [0b101, 0b101, 0b010, 0b010, 0b010],
	"Z": [0b111, 0b001, 0b010, 0b100, 0b111],
	".": [0b000, 0b000, 0b000, 0b000, 0b010],
	":": [0b000, 0b010, 0b000, 0b010, 0b000],
	"-": [0b000, 0b000, 0b111, 0b000, 0b000],
	"+": [0b000, 0b010, 0b111, 0b010, 0b000],
	"/": [0b001, 0b001, 0b010, 0b100, 0b100],
	"%": [0b101, 0b001, 0b010, 0b100, 0b101],
	" ": [0b000, 0b000, 0b000, 0b000, 0b000],
}


# ==============================================================================
# Perceptual Color Math (OKLab / OKLCH / Rec.709 Luma)
# ==============================================================================

static func _srgb_to_linear(c: float) -> float:
	if c <= 0.04045:
		return c / 12.92
	return pow((c + 0.055) / 1.055, 2.4)


static func _linear_to_srgb(c: float) -> float:
	c = clampf(c, 0.0, 1.0)
	if c <= 0.0031308:
		return 12.92 * c
	return 1.055 * pow(c, 1.0 / 2.4) - 0.055


static func _cbrt(x: float) -> float:
	if x < 0.0:
		return -pow(-x, 1.0 / 3.0)
	return pow(x, 1.0 / 3.0)


static func rgb_to_oklab(col: Color) -> Vector3:
	var r := _srgb_to_linear(clampf(col.r, 0.0, 1.0))
	var g := _srgb_to_linear(clampf(col.g, 0.0, 1.0))
	var b := _srgb_to_linear(clampf(col.b, 0.0, 1.0))

	var l := 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b
	var m := 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b
	var s := 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b

	var l_ := _cbrt(l)
	var m_ := _cbrt(m)
	var s_ := _cbrt(s)

	var ok_l := 0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_
	var ok_a := 1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_
	var ok_b := 0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_
	return Vector3(ok_l, ok_a, ok_b)


static func oklab_to_rgb(lab: Vector3, alpha: float = 1.0) -> Color:
	var l_ := lab.x + 0.3963377774 * lab.y + 0.2158037573 * lab.z
	var m_ := lab.x - 0.1055613458 * lab.y - 0.0638541728 * lab.z
	var s_ := lab.x - 0.0894841775 * lab.y - 1.2914855480 * lab.z

	var l := l_ * l_ * l_
	var m := m_ * m_ * m_
	var s := s_ * s_ * s_

	var r := +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s
	var g := -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s
	var b := -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s
	return Color(_linear_to_srgb(r), _linear_to_srgb(g), _linear_to_srgb(b), alpha)


static func oklab_dist(c1: Color, c2: Color) -> float:
	var a := rgb_to_oklab(c1)
	var b := rgb_to_oklab(c2)
	return a.distance_to(b)


static func rgb_to_luma(col: Color) -> float:
	return 0.2126 * col.r + 0.7152 * col.g + 0.0722 * col.b


static func _color_key(c: Color) -> int:
	if c.a <= 0.01:
		return -1
	return (c.r8 << 16) | (c.g8 << 8) | c.b8


static func _key_to_hex(k: int) -> String:
	var r := (k >> 16) & 0xFF
	var g := (k >> 8) & 0xFF
	var b := k & 0xFF
	return "#%02x%02x%02x" % [r, g, b]


## Generates a perceptually uniform hue-shifted pixel-art ramp in OKLCH space.
static func generate_hue_shifted_ramp(
	base_col: Color,
	steps: int = 5,
	light_mode: String = "warm_light_cool_shadow",
	hue_shift_strength: float = 0.35,
	min_luminance_step: float = 0.08
) -> Array[Color]:
	steps = clampi(steps, 3, 9)
	hue_shift_strength = clampf(hue_shift_strength, 0.0, 1.0)
	min_luminance_step = clampf(min_luminance_step, 0.02, 0.25)

	var base_lab := rgb_to_oklab(base_col)
	var base_l := clampf(base_lab.x, 0.20, 0.85)
	var base_c := sqrt(base_lab.y * base_lab.y + base_lab.z * base_lab.z)
	var base_h := atan2(base_lab.z, base_lab.y)  # radians in [-PI, PI]

	# Target hues in OKLCH radians: warm sunlight (~85 deg yellow-gold), cool shadow (~275 deg violet-indigo)
	var warm_h := deg_to_rad(85.0)
	var cool_h := deg_to_rad(275.0)
	var hi_target_h := warm_h
	var lo_target_h := cool_h
	if light_mode == "cool_light_warm_shadow":
		hi_target_h = deg_to_rad(215.0)  # cool cyan-sky light
		lo_target_h = deg_to_rad(25.0)   # warm mahogany-red shadow
	elif light_mode == "neutral":
		hi_target_h = base_h
		lo_target_h = base_h

	var mid_idx := int(steps / 2)
	var ramp: Array[Color] = []

	for i in range(steps):
		var delta := float(i - mid_idx)
		var norm := delta / maxf(1.0, float(steps - 1) * 0.5)  # roughly [-1.0, 1.0]

		# Luminance progression anchored at base_l, guaranteed >= min_luminance_step separation
		var target_l: float
		if i == mid_idx:
			target_l = base_l
		elif delta < 0.0:
			var span_lo := maxf(min_luminance_step * float(mid_idx), base_l - 0.14)
			target_l = base_l + (delta / float(mid_idx)) * span_lo
		else:
			var hi_steps := maxi(1, steps - 1 - mid_idx)
			var span_hi := maxf(min_luminance_step * float(hi_steps), 0.94 - base_l)
			target_l = base_l + (delta / float(hi_steps)) * span_hi
		target_l = clampf(target_l, 0.12, 0.96)

		# Shortest angular interpolation toward warm/cool pole
		var target_h := base_h
		if light_mode != "neutral" and i != mid_idx:
			var pole_h := hi_target_h if delta > 0.0 else lo_target_h
			var diff := wrapf(pole_h - base_h, -PI, PI)
			# Limit maximum rotation so ramp stays recognizably the same material
			var max_shift := deg_to_rad(42.0) * hue_shift_strength * absf(norm)
			target_h = base_h + clampf(diff * 0.45 * hue_shift_strength * absf(norm), -max_shift, max_shift)

		# Chroma curve: slightly boost mid-shadows, taper highlights so bright tones don't neon-clip
		var chroma_mul := 1.0
		if delta > 0.0:
			chroma_mul = lerpf(1.0, 0.58, absf(norm))
		elif delta < 0.0:
			chroma_mul = lerpf(1.0, 0.85, absf(norm))
		var target_c := clampf(base_c * chroma_mul, 0.0, 0.32)

		var out_lab := Vector3(target_l, target_c * cos(target_h), target_c * sin(target_h))
		var col := oklab_to_rgb(out_lab, 1.0)
		if i == mid_idx:
			col = Color(base_col.r, base_col.g, base_col.b, 1.0)
		ramp.append(col)

	return ramp


# ==============================================================================
# Pixel-Art Craft Forensics
# ==============================================================================

static func _is_dither_pixel(keys: PackedInt32Array, w: int, h: int, x: int, y: int, c_key: int) -> bool:
	# 1) 50% checkerboard / diagonal dither:
	# At least 2 diagonal neighbors match c_key AND at least 2 cardinal neighbors share a second opaque color.
	var diag_matches := 0
	var diag_offsets: Array[Vector2i] = [Vector2i(-1, -1), Vector2i(1, -1), Vector2i(-1, 1), Vector2i(1, 1)]
	for d: Vector2i in diag_offsets:
		var nx: int = x + d.x
		var ny: int = y + d.y
		if nx >= 0 and nx < w and ny >= 0 and ny < h:
			if keys[ny * w + nx] == c_key:
				diag_matches += 1

	var card_colors: Dictionary = {}
	var card_offsets: Array[Vector2i] = [Vector2i(1, 0), Vector2i(-1, 0), Vector2i(0, 1), Vector2i(0, -1)]
	for d: Vector2i in card_offsets:
		var nx: int = x + d.x
		var ny: int = y + d.y
		if nx >= 0 and nx < w and ny >= 0 and ny < h:
			var nk := keys[ny * w + nx]
			if nk >= 0 and nk != c_key:
				card_colors[nk] = int(card_colors.get(nk, 0)) + 1

	var max_card_cnt := 0
	for cnt in card_colors.values():
		max_card_cnt = maxi(max_card_cnt, int(cnt))

	if diag_matches >= 2 and max_card_cnt >= 2:
		return true

	# 2) Bayer 25% / 75% 2-step lattice dither:
	# Pixel sits inside a uniform cardinal surround (>= 3 matching cardinal neighbors of a second color)
	# AND repeats at >= 2 lattice offsets (+/-2, 0), (0, +/-2), or (+/-2, +/-2).
	if max_card_cnt >= 3:
		var step2_matches := 0
		var step2_offsets: Array[Vector2i] = [
			Vector2i(2, 0), Vector2i(-2, 0), Vector2i(0, 2), Vector2i(0, -2),
			Vector2i(2, 2), Vector2i(-2, 2), Vector2i(2, -2), Vector2i(-2, -2),
		]
		for d: Vector2i in step2_offsets:
			var nx: int = x + d.x
			var ny: int = y + d.y
			if nx >= 0 and nx < w and ny >= 0 and ny < h:
				if keys[ny * w + nx] == c_key:
					step2_matches += 1
		if step2_matches >= 2:
			return true

	return false


static func analyze_orphans(img: Image) -> Dictionary:
	var w := img.get_width()
	var h := img.get_height()
	var keys := PackedInt32Array()
	keys.resize(w * h)

	var total_opaque := 0
	for y in range(h):
		for x in range(w):
			var k := _color_key(img.get_pixel(x, y))
			keys[y * w + x] = k
			if k >= 0:
				total_opaque += 1

	var stray_coords: Array = []
	var orphan_coords: Array = []
	var all_stray_coords: Array = []
	var all_orphan_coords: Array = []
	var dither_count := 0
	var stray_count := 0
	var interior_orphan_count := 0

	var all_dirs: Array[Vector2i] = [
		Vector2i(1, 0), Vector2i(-1, 0), Vector2i(0, 1), Vector2i(0, -1),
		Vector2i(1, 1), Vector2i(-1, 1), Vector2i(1, -1), Vector2i(-1, -1)
	]

	for y in range(h):
		for x in range(w):
			var k := keys[y * w + x]
			if k < 0:
				continue

			var opaque_8 := 0
			var same_8 := 0
			for d: Vector2i in all_dirs:
				var nx: int = x + d.x
				var ny: int = y + d.y
				if nx >= 0 and nx < w and ny >= 0 and ny < h:
					var nk := keys[ny * w + nx]
					if nk >= 0:
						opaque_8 += 1
						if nk == k:
							same_8 += 1

			if opaque_8 == 0:
				stray_count += 1
				all_stray_coords.append([x, y])
				if stray_coords.size() < 64:
					stray_coords.append([x, y])
				continue

			# Using 8-connectivity preserves 1px diagonal strokes, diagonal outlines, and 50% checkerboard edges!
			if same_8 == 0:
				if _is_dither_pixel(keys, w, h, x, y, k):
					dither_count += 1
				else:
					interior_orphan_count += 1
					all_orphan_coords.append([x, y])
					if orphan_coords.size() < 64:
						orphan_coords.append([x, y])
			elif _is_dither_pixel(keys, w, h, x, y, k):
				# Still count intentional 50% checkerboard dither pixels in telemetry
				dither_count += 1

	var orphan_rate_pct := 0.0
	if total_opaque > 0:
		orphan_rate_pct = snappedf(float(interior_orphan_count + stray_count) * 100.0 / float(total_opaque), 0.01)

	return {
		"total_opaque_pixels": total_opaque,
		"floating_stray_pixels": stray_count,
		"interior_color_orphans": interior_orphan_count,
		"dither_checker_pixels": dither_count,
		"orphan_rate_pct": orphan_rate_pct,
		"stray_coords": stray_coords,
		"orphan_coords": orphan_coords,
		"_all_stray_coords": all_stray_coords,
		"_all_orphan_coords": all_orphan_coords,
	}


static func _scan_profile_jaggies(
	profile: PackedInt32Array,
	is_horizontal: bool,
	w: int,
	jaggy_set: Dictionary,
	jaggy_coords: Array,
	all_jaggy_coords: Array
) -> void:
	var n := profile.size()
	var idx := 0
	while idx < n:
		if profile[idx] == -9999:
			idx += 1
			continue
		var runs: Array = []  # Array of {val, start, len}
		var run_val := profile[idx]
		var run_start := idx
		var run_len := 1
		var slope_sign := 0
		var c := idx + 1
		var broke_on_reversal := false
		while c < n and profile[c] != -9999:
			var nv := profile[c]
			if nv == run_val:
				run_len += 1
			elif absi(nv - run_val) == 1:
				var dir_s := 1 if nv > run_val else -1
				if slope_sign == 0:
					slope_sign = dir_s
				if dir_s == slope_sign:
					runs.append({"val": run_val, "start": run_start, "len": run_len})
					run_val = nv
					run_start = c
					run_len = 1
				else:
					broke_on_reversal = true
					break
			else:
				break
			c += 1
		runs.append({"val": run_val, "start": run_start, "len": run_len})

		if runs.size() >= 3:
			for ri in range(1, runs.size() - 1):
				var l_prev: int = int(runs[ri - 1]["len"])
				var l_cur: int = int(runs[ri]["len"])
				var l_next: int = int(runs[ri + 1]["len"])
				# Classic jaggy: 1px pinch between >=3px steps, sharp non-monotonic spike, or alternating oscillation
				var is_pinch := (l_cur == 1 and l_prev >= 3 and l_next >= 3)
				var is_spike := (l_cur >= 3 and l_prev == 1 and l_next == 1)
				var is_osc := (ri >= 1 and ri + 2 < runs.size() and l_prev >= 3 and l_cur == 1 and l_next >= 2 and int(runs[ri + 2]["len"]) == 1)
				if is_pinch or is_spike or is_osc:
					var jx: int = int(runs[ri]["start"]) if is_horizontal else int(runs[ri]["val"])
					var jy: int = int(runs[ri]["val"]) if is_horizontal else int(runs[ri]["start"])
					var jidx := jy * w + jx
					if not jaggy_set.has(jidx):
						jaggy_set[jidx] = true
						all_jaggy_coords.append([jx, jy])
						if jaggy_coords.size() < 64:
							jaggy_coords.append([jx, jy])
		# On slope reversal, restart at the apex plateau (run_start) so the opposite slope includes the apex run!
		if broke_on_reversal:
			idx = maxi(idx + 1, run_start)
		else:
			idx = maxi(idx + 1, c)


static func analyze_jaggies(img: Image) -> Dictionary:
	var w := img.get_width()
	var h := img.get_height()
	var keys := PackedInt32Array()
	keys.resize(w * h)

	for y in range(h):
		for x in range(w):
			keys[y * w + x] = _color_key(img.get_pixel(x, y))

	# 1) 2x2 L-corner doubles on 1px diagonal strokes/outlines (zero false positives on clean 90-deg box corners)
	var l_double_set: Dictionary = {}
	var l_double_coords: Array = []
	var all_l_double_coords: Array = []
	var corners := [
		[Vector2i(1, 0), Vector2i(0, 1)],
		[Vector2i(-1, 0), Vector2i(0, 1)],
		[Vector2i(1, 0), Vector2i(0, -1)],
		[Vector2i(-1, 0), Vector2i(0, -1)],
	]

	for y in range(h):
		for x in range(w):
			var idx := y * w + x
			var k := keys[idx]
			if k < 0:
				continue
			for pair in corners:
				var d1: Vector2i = pair[0]
				var d2: Vector2i = pair[1]
				var p1 := Vector2i(x + d1.x, y + d1.y)
				var p2 := Vector2i(x + d2.x, y + d2.y)
				if p1.x < 0 or p1.x >= w or p1.y < 0 or p1.y >= h:
					continue
				if p2.x < 0 or p2.x >= w or p2.y < 0 or p2.y >= h:
					continue
				if keys[p1.y * w + p1.x] != k or keys[p2.y * w + p2.x] != k:
					continue

				# Opposite diagonal inside the L must NOT share k (otherwise it's a filled 2x2 block)
				var diag := Vector2i(x + d1.x + d2.x, y + d1.y + d2.y)
				if diag.x >= 0 and diag.x < w and diag.y >= 0 and diag.y < h and keys[diag.y * w + diag.x] == k:
					continue

				# Outer two cardinal neighbors must NOT share k (so P is strictly a 1px elbow)
				var opp1 := Vector2i(x - d1.x, y - d1.y)
				var opp2 := Vector2i(x - d2.x, y - d2.y)
				var opp1_same := opp1.x >= 0 and opp1.x < w and opp1.y >= 0 and opp1.y < h and keys[opp1.y * w + opp1.x] == k
				var opp2_same := opp2.x >= 0 and opp2.x < w and opp2.y >= 0 and opp2.y < h and keys[opp2.y * w + opp2.x] == k
				if opp1_same or opp2_same:
					continue

				# True diagonal L-double requires at least one leg to step outward/diagonally:
				# 45-deg continuation (p1 + d1 - d2, p2 + d2 - d1) or staircase step-out (p1 - d2, p2 - d1).
				# Clean 90-deg box corners (exterior or interior) never have outward diagonal continuations.
				var dcont1 := Vector2i(p1.x + d1.x - d2.x, p1.y + d1.y - d2.y)
				var dcont2 := Vector2i(p2.x + d2.x - d1.x, p2.y + d2.y - d1.y)
				var step_out1 := Vector2i(p1.x - d2.x, p1.y - d2.y)
				var step_out2 := Vector2i(p2.x - d1.x, p2.y - d1.y)

				var dcont1_same := dcont1.x >= 0 and dcont1.x < w and dcont1.y >= 0 and dcont1.y < h and keys[dcont1.y * w + dcont1.x] == k
				var dcont2_same := dcont2.x >= 0 and dcont2.x < w and dcont2.y >= 0 and dcont2.y < h and keys[dcont2.y * w + dcont2.x] == k
				var out1_same := step_out1.x >= 0 and step_out1.x < w and step_out1.y >= 0 and step_out1.y < h and keys[step_out1.y * w + step_out1.x] == k
				var out2_same := step_out2.x >= 0 and step_out2.x < w and step_out2.y >= 0 and step_out2.y < h and keys[step_out2.y * w + step_out2.x] == k

				if dcont1_same or dcont2_same or out1_same or out2_same:
					if not l_double_set.has(idx):
						l_double_set[idx] = true
						all_l_double_coords.append([x, y])
						if l_double_coords.size() < 64:
							l_double_coords.append([x, y])
					break

	# 2) Non-monotonic staircase jaggies along ALL 4 silhouette edge profiles (top, bottom, left, right)
	var jaggy_set: Dictionary = {}
	var jaggy_coords: Array = []
	var all_jaggy_coords: Array = []

	# Top & bottom profiles (y as function of x)
	for edge_dir in [-1, 1]:
		var edge_y_by_x := PackedInt32Array()
		edge_y_by_x.resize(w)
		for x in range(w):
			edge_y_by_x[x] = -9999
			if edge_dir == -1:
				for y in range(h):
					if keys[y * w + x] >= 0:
						edge_y_by_x[x] = y
						break
			else:
				for y in range(h - 1, -1, -1):
					if keys[y * w + x] >= 0:
						edge_y_by_x[x] = y
						break
		_scan_profile_jaggies(edge_y_by_x, true, w, jaggy_set, jaggy_coords, all_jaggy_coords)

	# Left & right profiles (x as function of y)
	for edge_dir in [-1, 1]:
		var edge_x_by_y := PackedInt32Array()
		edge_x_by_y.resize(h)
		for y in range(h):
			edge_x_by_y[y] = -9999
			if edge_dir == -1:
				for x in range(w):
					if keys[y * w + x] >= 0:
						edge_x_by_y[y] = x
						break
			else:
				for x in range(w - 1, -1, -1):
					if keys[y * w + x] >= 0:
						edge_x_by_y[y] = x
						break
		_scan_profile_jaggies(edge_x_by_y, false, w, jaggy_set, jaggy_coords, all_jaggy_coords)

	return {
		"l_double_count": l_double_set.size(),
		"staircase_jaggy_count": jaggy_set.size(),
		"total_jaggies": l_double_set.size() + jaggy_set.size(),
		"l_double_coords": l_double_coords,
		"staircase_coords": jaggy_coords,
		"_all_l_double_coords": all_l_double_coords,
		"_all_staircase_coords": all_jaggy_coords,
	}


static func analyze_banding(img: Image, expected_light_dir: Vector2 = Vector2(-0.7, -0.7)) -> Dictionary:
	var w := img.get_width()
	var h := img.get_height()
	var keys := PackedInt32Array()
	keys.resize(w * h)
	var lumas := PackedFloat32Array()
	lumas.resize(w * h)
	var dist := PackedInt32Array()
	dist.resize(w * h)
	var queue: Array[int] = []

	# Seed dist == 0 ONLY from transparent pixels (never opaque canvas borders so seamless tiles / portraits aren't misread)
	for y in range(h):
		for x in range(w):
			var idx := y * w + x
			var col := img.get_pixel(x, y)
			var k := _color_key(col)
			keys[idx] = k
			if k < 0:
				dist[idx] = 0
				lumas[idx] = 0.0
				queue.append(idx)
			else:
				dist[idx] = 999999
				lumas[idx] = rgb_to_luma(col)

	var card_dirs: Array[Vector2i] = [Vector2i(1, 0), Vector2i(-1, 0), Vector2i(0, 1), Vector2i(0, -1)]
	var head := 0
	while head < queue.size():
		var cur := queue[head]
		head += 1
		var cx := cur % w
		var cy := int(cur / w)
		var nd := dist[cur] + 1
		for d: Vector2i in card_dirs:
			var nx: int = cx + d.x
			var ny: int = cy + d.y
			if nx >= 0 and nx < w and ny >= 0 and ny < h:
				var nidx := ny * w + nx
				if dist[nidx] > nd:
					dist[nidx] = nd
					queue.append(nidx)

	var exp_dir := expected_light_dir.normalized() if expected_light_dir.length() > 0.001 else Vector2(-0.7071, -0.7071)

	# Detect hugging 1px bands at dist == 2 and concentric multi-tier bands at dist == 3,
	# while exempting intentional lit-side 1px rim highlights (brighter than interior and facing expected_light_dir).
	var band_flags := PackedByteArray()
	band_flags.resize(w * h)
	var band_dirs := PackedInt32Array()
	band_dirs.resize(w * h)
	for y in range(1, h - 1):
		for x in range(1, w - 1):
			var idx := y * w + x
			var k := keys[idx]
			var d_cur := dist[idx]
			if k < 0 or (d_cur != 2 and d_cur != 3):
				continue
			for di in range(card_dirs.size()):
				var d: Vector2i = card_dirs[di]
				var outer_idx: int = (y - d.y) * w + (x - d.x)
				var inner_idx: int = (y + d.y) * w + (x + d.x)
				if dist[outer_idx] == d_cur - 1 and dist[inner_idx] == d_cur + 1:
					var k_out := keys[outer_idx]
					var k_in := keys[inner_idx]
					if k_out >= 0 and k_in >= 0 and k != k_out and k != k_in and k_out != k_in:
						# Outward normal points from inner -> outer = (-d.x, -d.y)
						var outward := Vector2(float(-d.x), float(-d.y))
						var is_lit_rim := (d_cur == 2 and lumas[idx] > lumas[inner_idx] + 0.04 and outward.dot(exp_dir) > 0.35)
						if not is_lit_rim:
							band_flags[idx] = 1
							band_dirs[idx] = di + 1
							break

	# Keep connected banding components of length >= 4 pixels
	var visited := PackedByteArray()
	visited.resize(w * h)
	var banding_coords: Array = []
	var all_banding_coords: Array = []
	var banding_count := 0
	var all_dirs: Array[Vector2i] = [
		Vector2i(1, 0), Vector2i(-1, 0), Vector2i(0, 1), Vector2i(0, -1),
		Vector2i(1, 1), Vector2i(-1, 1), Vector2i(1, -1), Vector2i(-1, -1)
	]

	for y in range(1, h - 1):
		for x in range(1, w - 1):
			var start := y * w + x
			if band_flags[start] == 0 or visited[start] == 1:
				continue
			var comp: Array[int] = [start]
			visited[start] = 1
			var c_head := 0
			var ref_k := keys[start]
			var ref_d := dist[start]
			var min_bx := x
			var max_bx := x
			var min_by := y
			var max_by := y
			while c_head < comp.size():
				var cur := comp[c_head]
				c_head += 1
				var cx := cur % w
				var cy := int(cur / w)
				min_bx = mini(min_bx, cx)
				max_bx = maxi(max_bx, cx)
				min_by = mini(min_by, cy)
				max_by = maxi(max_by, cy)
				for d: Vector2i in all_dirs:
					var nx: int = cx + d.x
					var ny: int = cy + d.y
					if nx >= 0 and nx < w and ny >= 0 and ny < h:
						var nidx := ny * w + nx
						if band_flags[nidx] == 1 and visited[nidx] == 0 and keys[nidx] == ref_k and dist[nidx] == ref_d:
							visited[nidx] = 1
							comp.append(nidx)
			if comp.size() >= 4:
				# Exempt strictly straight 1px UI panel bevels that are brighter than interior (top/left bevels)
				var is_straight_line := (min_bx == max_bx) or (min_by == max_by)
				var is_ui_bevel := false
				if is_straight_line and ref_d == 2:
					var brighter_cnt := 0
					for p_idx in comp:
						var di_m1 := band_dirs[p_idx] - 1
						if di_m1 >= 0 and di_m1 < card_dirs.size():
							var dvec: Vector2i = card_dirs[di_m1]
							var in_idx := (int(p_idx / w) + dvec.y) * w + ((p_idx % w) + dvec.x)
							if in_idx >= 0 and in_idx < w * h and lumas[p_idx] > lumas[in_idx] + 0.05:
								brighter_cnt += 1
					if brighter_cnt == comp.size():
						is_ui_bevel = true
				if not is_ui_bevel:
					banding_count += comp.size()
					for p_idx in comp:
						var pt := [p_idx % w, int(p_idx / w)]
						all_banding_coords.append(pt)
						if banding_coords.size() < 64:
							banding_coords.append(pt)

	return {
		"banding_pixel_count": banding_count,
		"banding_coords": banding_coords,
		"_all_banding_coords": all_banding_coords,
	}


static func analyze_shading(img: Image, expected_light_dir: Vector2 = Vector2(-0.7, -0.7)) -> Dictionary:
	var w := img.get_width()
	var h := img.get_height()
	var keys := PackedInt32Array()
	keys.resize(w * h)
	var dist := PackedInt32Array()
	dist.resize(w * h)
	var lumas := PackedFloat32Array()
	lumas.resize(w * h)
	var queue: Array[int] = []
	var opaque_count := 0

	for y in range(h):
		for x in range(w):
			var idx := y * w + x
			var col := img.get_pixel(x, y)
			var k := _color_key(col)
			keys[idx] = k
			if k < 0:
				dist[idx] = 0
				lumas[idx] = 0.0
				queue.append(idx)
			else:
				dist[idx] = 999999
				lumas[idx] = rgb_to_luma(col)
				opaque_count += 1

	if opaque_count < 16:
		return {
			"evaluated": false,
			"has_directional_contrast": false,
			"pillow_shading_suspected": false,
			"light_alignment": 0.0,
			"detected_light_dir": [0.0, 0.0],
			"center_vs_rim_luma_delta": 0.0,
			"quadrant_luma_spread": 0.0,
			"luma_range": 0.0,
		}

	var card_dirs: Array[Vector2i] = [Vector2i(1, 0), Vector2i(-1, 0), Vector2i(0, 1), Vector2i(0, -1)]
	for y in range(h):
		for x in range(w):
			var idx := y * w + x
			if keys[idx] >= 0 and (x == 0 or y == 0 or x == w - 1 or y == h - 1):
				dist[idx] = 1
				queue.append(idx)

	var head := 0
	var max_dist := 0
	while head < queue.size():
		var cur := queue[head]
		head += 1
		var cx := cur % w
		var cy := int(cur / w)
		var nd := dist[cur] + 1
		for d: Vector2i in card_dirs:
			var nx: int = cx + d.x
			var ny: int = cy + d.y
			if nx >= 0 and nx < w and ny >= 0 and ny < h:
				var nidx := ny * w + nx
				if dist[nidx] > nd:
					dist[nidx] = nd
					if nd > max_dist:
						max_dist = nd
					queue.append(nidx)

	# Pass 1: compute centroid and luminance stats over the EXACT evaluated interior pixel set
	var eval_x_sum := 0.0
	var eval_y_sum := 0.0
	var eval_luma_sum := 0.0
	var eval_count := 0
	var min_luma := 1.0
	var max_luma := 0.0

	for y in range(h):
		for x in range(w):
			var idx := y * w + x
			if keys[idx] < 0:
				continue
			var d := dist[idx]
			if max_dist >= 3 and d == 1:
				continue
			var l := lumas[idx]
			eval_x_sum += float(x)
			eval_y_sum += float(y)
			eval_luma_sum += l
			eval_count += 1
			min_luma = minf(min_luma, l)
			max_luma = maxf(max_luma, l)

	if eval_count < 8:
		return {
			"evaluated": false,
			"has_directional_contrast": false,
			"pillow_shading_suspected": false,
			"light_alignment": 0.0,
			"detected_light_dir": [0.0, 0.0],
			"center_vs_rim_luma_delta": 0.0,
			"quadrant_luma_spread": 0.0,
			"luma_range": 0.0,
		}

	var cx_eval := eval_x_sum / float(eval_count)
	var cy_eval := eval_y_sum / float(eval_count)
	var mean_luma := eval_luma_sum / float(eval_count)
	var luma_range := max_luma - min_luma

	# Fix dead-rim bug when max_dist == 3 (where d == 1 is skipped, rim must be d == 2!)
	var rim_thresh := 2 if max_dist >= 3 else 1
	var center_thresh := maxi(rim_thresh + 1, int(ceil(float(max_dist) * 2.0 / 3.0)))

	# Pass 2: mean-centered luminance gradient vector + rim/center luma + rim-only 4-quadrant spread
	var rim_luma_sum := 0.0
	var rim_count := 0
	var center_luma_sum := 0.0
	var center_count := 0
	var quad_sum := [0.0, 0.0, 0.0, 0.0]  # TL, TR, BL, BR (rim pixels only)
	var quad_cnt := [0, 0, 0, 0]
	var luma_vec := Vector2.ZERO
	var total_luma_w := 0.0

	for y in range(h):
		for x in range(w):
			var idx := y * w + x
			if keys[idx] < 0:
				continue
			var d := dist[idx]
			if max_dist >= 3 and d == 1:
				continue
			var l := lumas[idx]
			var dx := float(x) - cx_eval
			var dy := float(y) - cy_eval
			var delta_l := l - mean_luma
			luma_vec += Vector2(dx, dy) * delta_l
			total_luma_w += absf(delta_l)

			if d <= rim_thresh:
				rim_luma_sum += l
				rim_count += 1
				var qi := (0 if dy < 0.0 else 2) + (0 if dx < 0.0 else 1)
				quad_sum[qi] += l
				quad_cnt[qi] += 1
			elif d >= center_thresh:
				center_luma_sum += l
				center_count += 1

	var exp_dir := expected_light_dir.normalized() if expected_light_dir.length() > 0.001 else Vector2(-0.7071, -0.7071)
	var detected_dir := Vector2.ZERO
	var light_alignment := 0.0
	var has_contrast := (luma_range >= 0.08 and total_luma_w > 0.001 and luma_vec.length() > 0.001)
	if has_contrast:
		detected_dir = luma_vec.normalized()
		light_alignment = detected_dir.dot(exp_dir)

	var rim_luma := rim_luma_sum / float(maxi(1, rim_count))
	var center_luma := center_luma_sum / float(maxi(1, center_count))
	var center_vs_rim := center_luma - rim_luma

	var min_q := 1.0
	var max_q := 0.0
	var valid_quads := 0
	for q in range(4):
		if quad_cnt[q] > 0:
			var ql: float = float(quad_sum[q]) / float(quad_cnt[q])
			min_q = minf(min_q, ql)
			max_q = maxf(max_q, ql)
			valid_quads += 1
	var quad_spread := (max_q - min_q) if valid_quads >= 3 else 0.0

	# Pillow shading: bright center + dark all-around rim with minimal directional spread across rim quadrants
	var pillow_suspected := (
		max_dist >= 3
		and center_count >= 4
		and rim_count >= 8
		and center_vs_rim > 0.12
		and quad_spread < 0.08
	)

	return {
		"evaluated": true,
		"has_directional_contrast": has_contrast,
		"pillow_shading_suspected": pillow_suspected,
		"light_alignment": snappedf(light_alignment, 0.001),
		"detected_light_dir": [snappedf(detected_dir.x, 0.001), snappedf(detected_dir.y, 0.001)],
		"center_vs_rim_luma_delta": snappedf(center_vs_rim, 0.001),
		"quadrant_luma_spread": snappedf(quad_spread, 0.001),
		"luma_range": snappedf(luma_range, 0.001),
	}


static func analyze_silhouette_islands(img: Image) -> Dictionary:
	var w := img.get_width()
	var h := img.get_height()
	var visited := PackedByteArray()
	visited.resize(w * h)
	var opaque := PackedByteArray()
	opaque.resize(w * h)
	for y in range(h):
		for x in range(w):
			if img.get_pixel(x, y).a > 0.01:
				opaque[y * w + x] = 1

	var all_dirs: Array[Vector2i] = [
		Vector2i(1, 0), Vector2i(-1, 0), Vector2i(0, 1), Vector2i(0, -1),
		Vector2i(1, 1), Vector2i(-1, 1), Vector2i(1, -1), Vector2i(-1, -1)
	]
	var comp_count := 0
	var largest_size := 0
	var detached_islands: Array = []

	for y in range(h):
		for x in range(w):
			var start := y * w + x
			if opaque[start] == 0 or visited[start] == 1:
				continue
			comp_count += 1
			var q: Array[int] = [start]
			visited[start] = 1
			var head := 0
			var min_x := x
			var max_x := x
			var min_y := y
			var max_y := y
			while head < q.size():
				var cur := q[head]
				head += 1
				var cx := cur % w
				var cy := int(cur / w)
				min_x = mini(min_x, cx)
				max_x = maxi(max_x, cx)
				min_y = mini(min_y, cy)
				max_y = maxi(max_y, cy)
				for d: Vector2i in all_dirs:
					var nx: int = cx + d.x
					var ny: int = cy + d.y
					if nx >= 0 and nx < w and ny >= 0 and ny < h:
						var nidx := ny * w + nx
						if opaque[nidx] == 1 and visited[nidx] == 0:
							visited[nidx] = 1
							q.append(nidx)
			var sz := q.size()
			if sz > largest_size:
				largest_size = sz
			# Small multi-pixel detached debris (2..8px; 1px strays are already caught by analyze_orphans)
			if sz >= 2 and sz <= 8:
				detached_islands.append({
					"pixels": sz,
					"center": [int((min_x + max_x) / 2.0), int((min_y + max_y) / 2.0)],
					"bounds": [min_x, min_y, max_x - min_x + 1, max_y - min_y + 1],
				})

	var filtered_detached: Array = []
	if largest_size >= 24 and comp_count > 1:
		for isl in detached_islands:
			if filtered_detached.size() < 24:
				filtered_detached.append(isl)

	return {
		"component_count": comp_count,
		"largest_component_pixels": largest_size,
		"detached_island_count": filtered_detached.size(),
		"detached_islands": filtered_detached,
	}


static func analyze_palette_hygiene(img: Image, max_colors: int = 0) -> Dictionary:
	var w := img.get_width()
	var h := img.get_height()
	var keys := PackedInt32Array()
	keys.resize(w * h)
	var color_counts: Dictionary = {}
	var color_objs: Dictionary = {}
	var color_first_coord: Dictionary = {}
	var semi_transparent := 0
	var pure_black := 0
	var pure_white := 0
	var opaque_total := 0

	for y in range(h):
		for x in range(w):
			var c := img.get_pixel(x, y)
			if c.a <= 0.01:
				keys[y * w + x] = -1
				continue
			opaque_total += 1
			if c.a < 0.99:
				semi_transparent += 1
			var k := _color_key(c)
			keys[y * w + x] = k
			color_counts[k] = int(color_counts.get(k, 0)) + 1
			if not color_objs.has(k):
				color_objs[k] = c
				color_first_coord[k] = [x, y]
			if c.r8 == 0 and c.g8 == 0 and c.b8 == 0:
				pure_black += 1
			elif c.r8 == 255 and c.g8 == 255 and c.b8 == 255:
				pure_white += 1

	var unique_keys: Array = color_objs.keys()
	var near_duplicates: Array = []
	var near_duplicate_total := 0
	var check_n := mini(unique_keys.size(), 256)
	var labs: Array[Vector3] = []
	var lab_by_key: Dictionary = {}
	for i in range(check_n):
		var uk: int = int(unique_keys[i])
		var lab := rgb_to_oklab(color_objs[uk])
		labs.append(lab)
		lab_by_key[uk] = lab

	for i in range(check_n):
		var c1: Color = color_objs[unique_keys[i]]
		for j in range(i + 1, check_n):
			var c2: Color = color_objs[unique_keys[j]]
			var de := labs[i].distance_to(labs[j])
			var max_srgb_diff := maxi(absi(c1.r8 - c2.r8), maxi(absi(c1.g8 - c2.g8), absi(c1.b8 - c2.b8)))
			# Near-black sRGB guard (max channel diff <= 4 catches #000000 vs #010101 where cbrt inflates OKLab)
			if (de > 0.0 and de < 0.03) or (max_srgb_diff > 0 and max_srgb_diff <= 4):
				near_duplicate_total += 1
				if near_duplicates.size() < 24:
					near_duplicates.append({
						"color_a": _key_to_hex(int(unique_keys[i])),
						"color_b": _key_to_hex(int(unique_keys[j])),
						"delta_e": snappedf(de, 0.0001),
					})

	# Touching low-contrast "value mud" pairs (adjacent clusters >= 4 shared border edges with |deltaL| < 0.05)
	var border_edges: Dictionary = {}
	for y in range(h):
		for x in range(w):
			var k := keys[y * w + x]
			if k < 0:
				continue
			if x + 1 < w:
				var kr := keys[y * w + (x + 1)]
				if kr >= 0 and kr != k:
					var pk := "%d:%d" % [mini(k, kr), maxi(k, kr)]
					border_edges[pk] = int(border_edges.get(pk, 0)) + 1
			if y + 1 < h:
				var kd := keys[(y + 1) * w + x]
				if kd >= 0 and kd != k:
					var pk := "%d:%d" % [mini(k, kd), maxi(k, kd)]
					border_edges[pk] = int(border_edges.get(pk, 0)) + 1

	var value_mud_pairs: Array = []
	var value_mud_total := 0
	for pk in border_edges.keys():
		if int(border_edges[pk]) < 4:
			continue
		var parts := str(pk).split(":")
		var ka := int(parts[0])
		var kb := int(parts[1])
		if not lab_by_key.has(ka) or not lab_by_key.has(kb):
			continue
		var la: Vector3 = lab_by_key[ka]
		var lb: Vector3 = lab_by_key[kb]
		var de := la.distance_to(lb)
		var dl := absf(la.x - lb.x)
		if de >= 0.04 and dl < 0.05:
			value_mud_total += 1
			if value_mud_pairs.size() < 16:
				value_mud_pairs.append({
					"color_a": _key_to_hex(ka),
					"color_b": _key_to_hex(kb),
					"delta_l": snappedf(dl, 0.001),
					"shared_edges": int(border_edges[pk]),
				})

	# Rare 1-2px leak colors (often accidental stray brush/palette clicks)
	var rare_leaks: Array = []
	var rare_leak_total := 0
	if opaque_total >= 32 and unique_keys.size() >= 4:
		for uk in unique_keys:
			var cnt: int = int(color_counts[uk])
			if cnt <= 2:
				rare_leak_total += 1
				if rare_leaks.size() < 16:
					rare_leaks.append({
						"color": _key_to_hex(int(uk)),
						"pixels": cnt,
						"sample_coord": color_first_coord[uk],
					})

	var pure_black_pct := snappedf(float(pure_black) * 100.0 / float(maxi(1, opaque_total)), 0.01)
	var pure_white_pct := snappedf(float(pure_white) * 100.0 / float(maxi(1, opaque_total)), 0.01)
	var over_budget := (max_colors > 0 and unique_keys.size() > max_colors)

	return {
		"unique_colors": unique_keys.size(),
		"max_colors": max_colors,
		"over_budget": over_budget,
		"semi_transparent_pixels": semi_transparent,
		"pure_black_pixels": pure_black,
		"pure_black_pct": pure_black_pct,
		"pure_white_pixels": pure_white,
		"pure_white_pct": pure_white_pct,
		"near_duplicate_pairs": near_duplicates,
		"near_duplicate_count": near_duplicate_total,
		"value_mud_pairs": value_mud_pairs,
		"value_mud_count": value_mud_total,
		"rare_leak_colors": rare_leaks,
		"rare_leak_count": rare_leak_total,
	}


static func audit_frame(img: Image, opts: Dictionary = {}) -> Dictionary:
	var max_colors: int = int(opts.get("max_colors", 0))
	var max_orphan_pct: float = float(opts.get("max_orphan_pct", 5.0))
	var expected_light_raw = opts.get("expected_light_dir", [-0.7, -0.7])
	var exp_light := Vector2(-0.7, -0.7)
	if expected_light_raw is Array and expected_light_raw.size() >= 2:
		exp_light = Vector2(float(expected_light_raw[0]), float(expected_light_raw[1]))

	var orphans := analyze_orphans(img)
	var jaggies := analyze_jaggies(img)
	var banding := analyze_banding(img, exp_light)
	var shading := analyze_shading(img, exp_light)
	var palette := analyze_palette_hygiene(img, max_colors)
	var silhouette := analyze_silhouette_islands(img)

	var issues: Array[Dictionary] = []
	if int(orphans["total_opaque_pixels"]) == 0:
		issues.append({
			"severity": "error",
			"category": "empty_frame",
			"message": "Frame is completely empty (0 opaque pixels).",
		})
	if int(orphans["floating_stray_pixels"]) > 0:
		issues.append({
			"severity": "error",
			"category": "stray_pixels",
			"message": "%d floating stray pixel(s) detected." % int(orphans["floating_stray_pixels"]),
		})
	if float(orphans["orphan_rate_pct"]) > max_orphan_pct:
		issues.append({
			"severity": "warning",
			"category": "orphan_rate",
			"message": "Orphan rate %.2f%% exceeds threshold %.2f%% (%d interior color orphans)." % [
				float(orphans["orphan_rate_pct"]), max_orphan_pct, int(orphans["interior_color_orphans"])
			],
		})
	if int(jaggies["l_double_count"]) > 0:
		issues.append({
			"severity": "warning",
			"category": "l_doubles",
			"message": "%d 2x2 diagonal L-corner double(s) detected on contours." % int(jaggies["l_double_count"]),
		})
	if int(jaggies["staircase_jaggy_count"]) > 0:
		issues.append({
			"severity": "warning",
			"category": "jaggies",
			"message": "%d non-monotonic staircase jaggy inflection(s) detected." % int(jaggies["staircase_jaggy_count"]),
		})
	if int(banding["banding_pixel_count"]) > 0:
		issues.append({
			"severity": "warning",
			"category": "banding",
			"message": "%d pixel(s) in parallel 1px outline-hugging banding strips." % int(banding["banding_pixel_count"]),
		})
	if bool(shading["pillow_shading_suspected"]):
		issues.append({
			"severity": "warning",
			"category": "pillow_shading",
			"message": "Pillow shading suspected (bright center delta=%.2f, uniform rim spread=%.2f)." % [
				float(shading["center_vs_rim_luma_delta"]), float(shading["quadrant_luma_spread"])
			],
		})
	if bool(shading.get("has_directional_contrast", false)) and float(shading["light_alignment"]) < -0.35:
		issues.append({
			"severity": "warning",
			"category": "light_direction",
			"message": "Detected lighting direction opposes expected_light_dir (alignment=%.2f, detected=%s)." % [
				float(shading["light_alignment"]), str(shading["detected_light_dir"])
			],
		})
	if int(silhouette["detached_island_count"]) > 0:
		issues.append({
			"severity": "warning",
			"category": "detached_islands",
			"message": "%d small detached silhouette fragment(s) (2-8 px) found across %d total island(s)." % [
				int(silhouette["detached_island_count"]), int(silhouette["component_count"])
			],
		})
	if bool(palette["over_budget"]):
		issues.append({
			"severity": "error",
			"category": "palette_budget",
			"message": "Uses %d colors, exceeding max_colors budget of %d." % [
				int(palette["unique_colors"]), int(palette["max_colors"])
			],
		})
	if int(palette["near_duplicate_count"]) > 0:
		issues.append({
			"severity": "warning",
			"category": "near_duplicate_colors",
			"message": "%d near-duplicate color pair(s) (OKLab deltaE < 0.03 or near-black sRGB <= 4) detected." % int(palette["near_duplicate_count"]),
		})
	if int(palette["semi_transparent_pixels"]) > 0:
		issues.append({
			"severity": "warning",
			"category": "semi_transparency",
			"message": "%d semi-transparent pixel(s) detected (anti-aliasing / opacity leak)." % int(palette["semi_transparent_pixels"]),
		})
	if int(palette["value_mud_count"]) > 0:
		issues.append({
			"severity": "warning",
			"category": "value_mud",
			"message": "%d touching low-contrast color pair(s) (OKLab |deltaL| < 0.05) may blend muddily at 1x." % int(palette["value_mud_count"]),
		})

	var has_errors := false
	for iss in issues:
		if str(iss["severity"]) == "error":
			has_errors = true
			break

	var status := "PASS"
	if has_errors:
		status = "FAIL"
	elif not issues.is_empty():
		status = "WARN"

	return {
		"status": status,
		"issue_count": issues.size(),
		"issues": issues,
		"orphans": orphans,
		"jaggies": jaggies,
		"banding": banding,
		"shading": shading,
		"palette": palette,
		"silhouette": silhouette,
	}


static func strip_internal_coords(audit_data: Dictionary) -> Dictionary:
	var clean: Dictionary = audit_data.duplicate(true)
	for sec_name in ["orphans", "jaggies", "banding"]:
		if clean.has(sec_name) and clean[sec_name] is Dictionary:
			var sec: Dictionary = clean[sec_name]
			var to_erase: Array[String] = []
			for k in sec.keys():
				if str(k).begins_with("_"):
					to_erase.append(str(k))
			for ek in to_erase:
				sec.erase(ek)
	return clean


static func _count_diff_pixels(img_a: Image, img_b: Image) -> int:
	var w := mini(img_a.get_width(), img_b.get_width())
	var h := mini(img_a.get_height(), img_b.get_height())
	var diff := 0
	for y in range(h):
		for x in range(w):
			var ca := img_a.get_pixel(x, y)
			var cb := img_b.get_pixel(x, y)
			# Transparent pixel pairs are visually identical regardless of hidden RGB bytes
			if ca.a <= 0.01 and cb.a <= 0.01:
				continue
			if ca.r8 != cb.r8 or ca.g8 != cb.g8 or ca.b8 != cb.b8 or ca.a8 != cb.a8:
				diff += 1
	return diff


static func audit_animation(frames_imgs: Array, frame_indices: Array, is_loop: bool = true) -> Dictionary:
	var n := frames_imgs.size()
	if n <= 1:
		return {"evaluated": false, "frames_audited": n}

	var baselines: Array[int] = []
	var areas: Array[int] = []
	var center_xs: Array[float] = []
	var empty_frames: Array[int] = []
	var per_frame: Array = []

	for i in range(n):
		var img: Image = frames_imgs[i]
		var fidx: int = int(frame_indices[i])
		var rect := img.get_used_rect()
		var area := 0
		var w := img.get_width()
		var h := img.get_height()
		for y in range(rect.position.y, rect.position.y + rect.size.y):
			for x in range(rect.position.x, rect.position.x + rect.size.x):
				if x >= 0 and x < w and y >= 0 and y < h and img.get_pixel(x, y).a > 0.01:
					area += 1
		var baseline_y := (rect.position.y + rect.size.y) if (rect.has_area() and area > 0) else -1
		var cx := (float(rect.position.x) + float(rect.size.x) * 0.5) if (rect.has_area() and area > 0) else -1.0
		if area > 0:
			baselines.append(baseline_y)
			areas.append(area)
			center_xs.append(cx)
		else:
			empty_frames.append(fidx)
		per_frame.append({
			"frame": fidx,
			"opaque_pixels": area,
			"baseline_y": baseline_y,
			"bounds": [rect.position.x, rect.position.y, rect.size.x, rect.size.y],
		})

	var baseline_drift := 0
	if baselines.size() >= 2:
		var min_b := baselines[0]
		var max_b := baselines[0]
		for b in baselines:
			min_b = mini(min_b, b)
			max_b = maxi(max_b, b)
		baseline_drift = max_b - min_b

	var area_variance_pct := 0.0
	if areas.size() >= 2:
		var min_a := areas[0]
		var max_a := areas[0]
		var sum_a := 0
		for a in areas:
			min_a = mini(min_a, a)
			max_a = maxi(max_a, a)
			sum_a += a
		var mean_a := float(sum_a) / float(areas.size())
		if mean_a > 0.0:
			area_variance_pct = snappedf(float(max_a - min_a) * 100.0 / mean_a, 0.01)

	var duplicate_adjacent: Array = []
	var step_diffs: Array[int] = []
	for i in range(n - 1):
		var d := _count_diff_pixels(frames_imgs[i], frames_imgs[i + 1])
		step_diffs.append(d)
		if d == 0:
			duplicate_adjacent.append([int(frame_indices[i]), int(frame_indices[i + 1])])

	var wrap_diff := _count_diff_pixels(frames_imgs[n - 1], frames_imgs[0])
	var mean_step := 0.0
	for d in step_diffs:
		mean_step += float(d)
	mean_step /= float(maxi(1, step_diffs.size()))
	var wrap_ratio := snappedf(float(wrap_diff) / mean_step, 0.01) if mean_step > 0.0 else 1.0

	var issues: Array[Dictionary] = []
	if not empty_frames.is_empty():
		issues.append({
			"severity": "error",
			"category": "empty_frame",
			"message": "%d empty frame(s) in animation: %s" % [empty_frames.size(), str(empty_frames)],
		})
	if baseline_drift > 0:
		issues.append({
			"severity": "warning",
			"category": "baseline_drift",
			"message": "Foot/baseline Y drifts by %d px across frames (use align_cel with baseline_y to lock)." % baseline_drift,
		})
	if area_variance_pct > 25.0:
		issues.append({
			"severity": "warning",
			"category": "mass_flicker",
			"message": "Opaque silhouette area varies by %.1f%% across frames." % area_variance_pct,
		})
	if not duplicate_adjacent.is_empty():
		issues.append({
			"severity": "warning",
			"category": "duplicate_frames",
			"message": "%d adjacent identical frame pair(s) found: %s" % [duplicate_adjacent.size(), str(duplicate_adjacent)],
		})
	if is_loop and n >= 3 and wrap_ratio > 2.2:
		issues.append({
			"severity": "warning",
			"category": "loop_wrap_jump",
			"message": "Loop wrap delta (%d px) is %.2fx mean frame delta (%.1f px)." % [wrap_diff, wrap_ratio, mean_step],
		})

	return {
		"evaluated": true,
		"is_loop": is_loop,
		"frames_audited": n,
		"empty_frames": empty_frames,
		"baseline_y_drift": baseline_drift,
		"area_variance_pct": area_variance_pct,
		"duplicate_adjacent_frames": duplicate_adjacent,
		"mean_step_diff_pixels": snappedf(mean_step, 0.1),
		"loop_wrap_diff_pixels": wrap_diff,
		"loop_wrap_jump_ratio": wrap_ratio,
		"per_frame": per_frame,
		"issues": issues,
	}


# ==============================================================================
# Diagnostic Vision Renderers (Bitmap Labels, Backdrops, Overlays, Contact Sheet)
# ==============================================================================

static func draw_mini_text(img: Image, text: String, x: int, y: int, col: Color, scale: int = 1, max_x: int = -1) -> void:
	var w := img.get_width()
	var h := img.get_height()
	var limit_x := mini(w, max_x) if max_x >= 0 else w
	var up := text.to_upper()
	var cursor_x := x
	for ci in range(up.length()):
		if cursor_x >= limit_x:
			break
		var ch := up.substr(ci, 1)
		var rows: Array = MINI_FONT.get(ch, MINI_FONT[" "])
		for ry in range(rows.size()):
			var bits: int = int(rows[ry])
			for rx in range(3):
				if (bits & (1 << (2 - rx))) != 0:
					for sy in range(scale):
						for sx in range(scale):
							var px := cursor_x + rx * scale + sx
							var py := y + ry * scale + sy
							if px >= 0 and px < limit_x and py >= 0 and py < h:
								img.set_pixel(px, py, col)
		cursor_x += 4 * scale


static func apply_backdrop(img: Image, bg_spec: String) -> Image:
	var bg := bg_spec.strip_edges().to_lower()
	if bg == "" or bg == "transparent":
		return img.duplicate()

	var w := img.get_width()
	var h := img.get_height()
	var out := Image.create_empty(w, h, false, Image.FORMAT_RGBA8)

	if bg == "checker":
		var c_a := Color(0.24, 0.25, 0.28, 1.0)
		var c_b := Color(0.32, 0.33, 0.37, 1.0)
		var cell := maxi(4, mini(16, int(mini(w, h) / 8)))
		for y in range(h):
			var cy := int(y / cell)
			for x in range(w):
				var cx := int(x / cell)
				out.set_pixel(x, y, c_a if ((cx + cy) & 1) == 0 else c_b)
	else:
		var fill_col := Color(0.10, 0.11, 0.15, 1.0)
		if bg == "dark":
			fill_col = Color(0.10, 0.11, 0.15, 1.0)
		elif bg == "light":
			fill_col = Color(0.85, 0.87, 0.91, 1.0)
		elif Color.html_is_valid(bg):
			fill_col = Color.html(bg)
			fill_col.a = 1.0
		out.fill(fill_col)

	out.blend_rect(img, Rect2i(0, 0, w, h), Vector2i.ZERO)
	return out


static func render_defect_overlay(img: Image, audit_data: Dictionary) -> Image:
	var w := img.get_width()
	var h := img.get_height()
	var out := Image.create_empty(w, h, false, Image.FORMAT_RGBA8)

	# Dim original sprite to 45% brightness so color-coded defect markers pop clearly
	for y in range(h):
		for x in range(w):
			var c := img.get_pixel(x, y)
			if c.a > 0.01:
				out.set_pixel(x, y, Color(c.r * 0.45, c.g * 0.45, c.b * 0.45, c.a))

	# Banding -> bright yellow (uses full _all_* list when present so >64 defects are all highlighted!)
	var banding: Dictionary = audit_data.get("banding", {})
	var band_pts: Array = banding.get("_all_banding_coords", banding.get("banding_coords", []))
	for pt in band_pts:
		var px: int = int(pt[0])
		var py: int = int(pt[1])
		if px >= 0 and px < w and py >= 0 and py < h:
			out.set_pixel(px, py, Color(1.0, 0.84, 0.0, 1.0))

	# Jaggies / L-doubles -> bright magenta
	var jaggies: Dictionary = audit_data.get("jaggies", {})
	var l_pts: Array = jaggies.get("_all_l_double_coords", jaggies.get("l_double_coords", []))
	for pt in l_pts:
		var px: int = int(pt[0])
		var py: int = int(pt[1])
		if px >= 0 and px < w and py >= 0 and py < h:
			out.set_pixel(px, py, Color(1.0, 0.0, 1.0, 1.0))
	var s_pts: Array = jaggies.get("_all_staircase_coords", jaggies.get("staircase_coords", []))
	for pt in s_pts:
		var px: int = int(pt[0])
		var py: int = int(pt[1])
		if px >= 0 and px < w and py >= 0 and py < h:
			out.set_pixel(px, py, Color(0.85, 0.15, 1.0, 1.0))

	# Orphans & strays -> bright red
	var orphans: Dictionary = audit_data.get("orphans", {})
	var orp_pts: Array = orphans.get("_all_orphan_coords", orphans.get("orphan_coords", []))
	for pt in orp_pts:
		var px: int = int(pt[0])
		var py: int = int(pt[1])
		if px >= 0 and px < w and py >= 0 and py < h:
			out.set_pixel(px, py, Color(1.0, 0.2, 0.25, 1.0))
	var stray_pts: Array = orphans.get("_all_stray_coords", orphans.get("stray_coords", []))
	for pt in stray_pts:
		var px: int = int(pt[0])
		var py: int = int(pt[1])
		if px >= 0 and px < w and py >= 0 and py < h:
			out.set_pixel(px, py, Color(1.0, 0.0, 0.0, 1.0))

	return out


static func _draw_grid_and_rulers(
	scaled_img: Image,
	src_w: int,
	src_h: int,
	scale_x: float,
	scale_y: float,
	origin_x: int,
	origin_y: int,
	show_grid: bool,
	grid_step: int,
	show_rulers: bool
) -> Image:
	var sw := scaled_img.get_width()
	var sh := scaled_img.get_height()
	var work: Image = scaled_img.duplicate()

	if show_grid and minf(scale_x, scale_y) >= 3.0:
		var minor_col := Color(0.5, 0.55, 0.65, 0.28)
		var major_col := Color(0.95, 0.85, 0.35, 0.65)
		var step := maxi(1, grid_step)
		for gx in range(1, src_w):
			var px := int(roundf(float(gx) * scale_x))
			if px >= 0 and px < sw:
				var is_major := ((origin_x + gx) % step == 0)
				var col := major_col if is_major else minor_col
				for py in range(sh):
					var dst := work.get_pixel(px, py)
					work.set_pixel(px, py, dst.blend(col))
		for gy in range(1, src_h):
			var py := int(roundf(float(gy) * scale_y))
			if py >= 0 and py < sh:
				var is_major := ((origin_y + gy) % step == 0)
				var col := major_col if is_major else minor_col
				for px in range(sw):
					var dst := work.get_pixel(px, py)
					work.set_pixel(px, py, dst.blend(col))

	if not show_rulers:
		return work

	var margin_top := 14
	var margin_left := 22
	var out := Image.create_empty(sw + margin_left, sh + margin_top, false, Image.FORMAT_RGBA8)
	var ruler_bg := Color(0.11, 0.12, 0.16, 1.0)
	var ruler_border := Color(0.32, 0.36, 0.45, 1.0)
	var tick_col := Color(0.88, 0.90, 0.96, 1.0)
	out.fill(ruler_bg)
	out.blit_rect(work, Rect2i(0, 0, sw, sh), Vector2i(margin_left, margin_top))

	# Separator borders
	for x in range(out.get_width()):
		out.set_pixel(x, margin_top - 1, ruler_border)
	for y in range(out.get_height()):
		out.set_pixel(margin_left - 1, y, ruler_border)

	# Align ruler ticks to exact world grid_step multiples even when cropped to a sub-region
	var step := maxi(1, grid_step)
	while float(step) * scale_x < 18.0 and step < src_w:
		step *= 2
	var first_gx := (step - (origin_x % step)) % step
	for gx in range(first_gx, src_w, step):
		var px := margin_left + int(roundf(float(gx) * scale_x))
		if px >= margin_left and px < out.get_width() - 4:
			for ty in range(margin_top - 4, margin_top - 1):
				out.set_pixel(px, ty, tick_col)
			draw_mini_text(out, str(origin_x + gx), px + 1, 3, tick_col, 1, out.get_width())

	var y_step := maxi(1, grid_step)
	while float(y_step) * scale_y < 10.0 and y_step < src_h:
		y_step *= 2
	var first_gy := (y_step - (origin_y % y_step)) % y_step
	for gy in range(first_gy, src_h, y_step):
		var py := margin_top + int(roundf(float(gy) * scale_y))
		if py >= margin_top and py < out.get_height() - 5:
			for tx in range(margin_left - 4, margin_left - 1):
				out.set_pixel(tx, py, tick_col)
			draw_mini_text(out, str(origin_y + gy), 2, py + 1, tick_col, 1, margin_left - 2)

	return out


## Full diagnostic capture pipeline supporting silhouette, value_check, tile_preview,
## onion_skin, diff, defect_overlay, backdrops, grid/rulers, and dual_scale.
static func render_diagnostic_capture(
	base_img: Image,
	opts: Dictionary,
	api: Node,
	project,
	frame_idx: int,
	compositor,
	single_layer_idx: int = -1,
	crop_rect: Rect2i = Rect2i()
) -> Dictionary:
	var mode: String = str(opts.get("mode", "normal")).strip_edges().to_lower()
	var background: String = str(opts.get("background", "transparent")).strip_edges().to_lower()
	var show_grid: bool = bool(opts.get("show_grid", false))
	var grid_step: int = clampi(int(opts.get("grid_step", 8)), 1, 64)
	var show_rulers: bool = bool(opts.get("show_rulers", false))
	var dual_scale: bool = bool(opts.get("dual_scale", false))
	var tile_rx: int = clampi(int(opts.get("tile_repeat_x", 3)), 1, 6)
	var tile_ry: int = clampi(int(opts.get("tile_repeat_y", 3)), 1, 6)
	var onion_past: int = clampi(int(opts.get("onion_past", 1)), 0, 5)
	var onion_future: int = clampi(int(opts.get("onion_future", 1)), 0, 5)

	var work: Image = base_img.duplicate()
	var w := work.get_width()
	var h := work.get_height()
	var origin_x := crop_rect.position.x if crop_rect.has_area() else 0
	var origin_y := crop_rect.position.y if crop_rect.has_area() else 0
	var extra_meta: Dictionary = {}

	match mode:
		"silhouette":
			var fg := Color(0.96, 0.97, 1.0, 1.0)
			if background == "light":
				fg = Color(0.08, 0.09, 0.12, 1.0)
			elif background == "transparent":
				background = "dark"
			for y in range(h):
				for x in range(w):
					var c := work.get_pixel(x, y)
					work.set_pixel(x, y, Color(fg.r, fg.g, fg.b, 1.0) if c.a > 0.01 else Color(0, 0, 0, 0))
		"value_check":
			for y in range(h):
				for x in range(w):
					var c := work.get_pixel(x, y)
					if c.a > 0.01:
						var v := rgb_to_luma(c)
						work.set_pixel(x, y, Color(v, v, v, c.a))
		"tile_preview":
			var tiled := Image.create_empty(w * tile_rx, h * tile_ry, false, Image.FORMAT_RGBA8)
			for ty in range(tile_ry):
				for tx in range(tile_rx):
					tiled.blit_rect(work, Rect2i(0, 0, w, h), Vector2i(tx * w, ty * h))
			work = tiled
			w = work.get_width()
			h = work.get_height()
			extra_meta["tile_repeat"] = [tile_rx, tile_ry]
		"onion_skin":
			var onion := Image.create_empty(w, h, false, Image.FORMAT_RGBA8)
			var total_frames: int = project.frames.size() if project != null else 1
			for p in range(onion_past, 0, -1):
				var pf := frame_idx - p
				if pf >= 0 and pf < total_frames:
					var pimg: Image = compositor.composite_frame(api, project, pf, single_layer_idx)
					if crop_rect.has_area():
						pimg = pimg.get_region(crop_rect)
					var alpha_mul := 0.40 / float(p)
					for y in range(mini(h, pimg.get_height())):
						for x in range(mini(w, pimg.get_width())):
							var c := pimg.get_pixel(x, y)
							if c.a > 0.01:
								var tint := Color(0.25, 0.55, 1.0, c.a * alpha_mul)
								onion.set_pixel(x, y, onion.get_pixel(x, y).blend(tint))
			for nf_off in range(onion_future, 0, -1):
				var nf := frame_idx + nf_off
				if nf >= 0 and nf < total_frames:
					var nimg: Image = compositor.composite_frame(api, project, nf, single_layer_idx)
					if crop_rect.has_area():
						nimg = nimg.get_region(crop_rect)
					var alpha_mul := 0.40 / float(nf_off)
					for y in range(mini(h, nimg.get_height())):
						for x in range(mini(w, nimg.get_width())):
							var c := nimg.get_pixel(x, y)
							if c.a > 0.01:
								var tint := Color(1.0, 0.30, 0.35, c.a * alpha_mul)
								onion.set_pixel(x, y, onion.get_pixel(x, y).blend(tint))
			onion.blend_rect(work, Rect2i(0, 0, w, h), Vector2i.ZERO)
			work = onion
			if background == "transparent":
				background = "dark"
		"diff":
			var total_frames_d: int = project.frames.size() if project != null else 1
			var default_cmp := (frame_idx - 1) if frame_idx > 0 else (total_frames_d - 1 if total_frames_d > 1 else 0)
			var cmp_frame: int = int(opts.get("compare_frame", default_cmp)) if (opts.has("compare_frame") and opts["compare_frame"] != null) else default_cmp
			if project != null and cmp_frame >= 0 and cmp_frame < project.frames.size():
				var cmp_img: Image = compositor.composite_frame(api, project, cmp_frame, single_layer_idx)
				if crop_rect.has_area():
					cmp_img = cmp_img.get_region(crop_rect)
				var diff_out := Image.create_empty(w, h, false, Image.FORMAT_RGBA8)
				var changed_px := 0
				for y in range(h):
					for x in range(w):
						var ca := work.get_pixel(x, y)
						var cb := cmp_img.get_pixel(x, y) if (x < cmp_img.get_width() and y < cmp_img.get_height()) else Color(0, 0, 0, 0)
						var both_trans := (ca.a <= 0.01 and cb.a <= 0.01)
						var same := both_trans or (ca.r8 == cb.r8 and ca.g8 == cb.g8 and ca.b8 == cb.b8 and ca.a8 == cb.a8)
						if same:
							if ca.a > 0.01:
								diff_out.set_pixel(x, y, Color(ca.r * 0.35, ca.g * 0.35, ca.b * 0.35, ca.a))
						else:
							changed_px += 1
							if cb.a <= 0.01 and ca.a > 0.01:
								diff_out.set_pixel(x, y, Color(0.0, 0.90, 1.0, 1.0))  # added -> cyan
							elif ca.a <= 0.01 and cb.a > 0.01:
								diff_out.set_pixel(x, y, Color(1.0, 0.67, 0.0, 1.0))  # removed -> amber
							else:
								diff_out.set_pixel(x, y, Color(1.0, 0.16, 0.52, 1.0))  # modified -> magenta
				work = diff_out
				extra_meta["compare_frame"] = cmp_frame
				extra_meta["changed_pixels"] = changed_px
				if background == "transparent":
					background = "dark"
		"defect_overlay":
			var audit_data := audit_frame(work, opts)
			work = render_defect_overlay(work, audit_data)
			extra_meta["audit_status"] = audit_data["status"]
			extra_meta["issue_count"] = audit_data["issue_count"]
			if background == "transparent":
				background = "dark"

	var pre_scale_w := work.get_width()
	var pre_scale_h := work.get_height()
	var one_x_img: Image = apply_backdrop(work, background) if dual_scale else null

	var req_scale := float(opts.get("scale", 1.0))
	if req_scale <= 0.0 or req_scale > 32.0:
		req_scale = 1.0

	# Uniformly cap scale before 4096 clamp and max_size so aspect ratio is NEVER distorted and rulers stay 1:1 aligned
	var max_dim_cap := 4096.0
	if opts.has("max_size") and opts["max_size"] != null:
		var max_s := int(opts["max_size"])
		if max_s > 0:
			max_dim_cap = minf(max_dim_cap, float(max_s))
	# Reserve room for rulers or dual_scale 1x panel if requested
	var max_w_cap := max_dim_cap
	var max_h_cap := max_dim_cap
	if show_rulers:
		max_w_cap = maxf(16.0, max_w_cap - 22.0)
		max_h_cap = maxf(16.0, max_h_cap - 14.0)
	if dual_scale and one_x_img != null:
		var panel_reserve := float(maxi(one_x_img.get_width() + 16, 48) + 12)
		max_w_cap = maxf(16.0, max_w_cap - panel_reserve)

	var max_uniform_scale := minf(max_w_cap / float(maxi(1, pre_scale_w)), max_h_cap / float(maxi(1, pre_scale_h)))
	var eff_scale := minf(req_scale, max_uniform_scale)
	var was_capped := (eff_scale < req_scale - 0.0005)

	var scaled: Image = work.duplicate()
	var cur_w := pre_scale_w
	var cur_h := pre_scale_h

	if absf(eff_scale - 1.0) > 0.001:
		var tw := maxi(1, int(roundf(float(pre_scale_w) * eff_scale)))
		var th := maxi(1, int(roundf(float(pre_scale_h) * eff_scale)))
		scaled.resize(tw, th, Image.INTERPOLATE_NEAREST)
		cur_w = tw
		cur_h = th

	var scale_x := float(cur_w) / float(maxi(1, pre_scale_w))
	var scale_y := float(cur_h) / float(maxi(1, pre_scale_h))
	var is_downscaled := (cur_w < pre_scale_w or cur_h < pre_scale_h or was_capped)
	scaled = apply_backdrop(scaled, background)

	if show_grid or show_rulers:
		scaled = _draw_grid_and_rulers(scaled, pre_scale_w, pre_scale_h, scale_x, scale_y, origin_x, origin_y, show_grid, grid_step, show_rulers)

	if dual_scale and one_x_img != null:
		var gap := 12
		var pad := 8
		var panel_w := maxi(one_x_img.get_width() + pad * 2, 48)
		var out_w := panel_w + gap + scaled.get_width()
		var out_h := maxi(one_x_img.get_height() + 20, scaled.get_height())
		var combined := Image.create_empty(out_w, out_h, false, Image.FORMAT_RGBA8)
		combined.fill(Color(0.09, 0.10, 0.13, 1.0))
		draw_mini_text(combined, "1X", pad, 4, Color(0.85, 0.88, 0.95, 1.0), 1, panel_w)
		var ox := int((panel_w - one_x_img.get_width()) / 2)
		var oy := 14 + int(maxi(0, (out_h - 14 - one_x_img.get_height()) / 2))
		combined.blit_rect(one_x_img, Rect2i(0, 0, one_x_img.get_width(), one_x_img.get_height()), Vector2i(ox, oy))
		var sy := int(maxi(0, (out_h - scaled.get_height()) / 2))
		combined.blit_rect(scaled, Rect2i(0, 0, scaled.get_width(), scaled.get_height()), Vector2i(panel_w + gap, sy))
		scaled = combined

	return {
		"image": scaled,
		"downscaled": is_downscaled,
		"effective_scale": snappedf(scale_x, 0.001),
		"mode": mode,
		"background": background,
		"extra": extra_meta,
	}


## Renders a labeled multi-frame contact sheet grid into a single PNG Image.
static func render_contact_sheet(
	frames_imgs: Array,
	frame_indices: Array,
	durations: Array,
	opts: Dictionary = {}
) -> Image:
	var n := frames_imgs.size()
	if n == 0:
		return Image.create_empty(16, 16, false, Image.FORMAT_RGBA8)

	var src_w: int = frames_imgs[0].get_width()
	var src_h: int = frames_imgs[0].get_height()
	var scale_i: int = int(opts.get("scale", 0))
	if scale_i <= 0:
		# Auto-pick a crisp integer scale targeting ~96-160px per cell
		var target_cell := 128
		scale_i = clampi(int(target_cell / maxi(1, maxi(src_w, src_h))), 1, 8)
	else:
		scale_i = clampi(scale_i, 1, 16)

	var cols: int = int(opts.get("columns", 0))
	if cols <= 0:
		cols = mini(n, 4 if src_w * scale_i >= 96 else 6)
	cols = clampi(cols, 1, maxi(1, n))
	var rows: int = int(ceil(float(n) / float(cols)))

	var padding: int = clampi(int(opts.get("padding", 8)), 2, 32)
	var header_h := 12
	var max_sheet_dim: int = clampi(int(opts.get("max_sheet_size", 2048)), 256, 4096)

	# Auto-step down integer scale if total sheet would exceed max_sheet_dim (prevents huge/OOM PNGs)
	while scale_i > 1:
		var test_w := padding + cols * (src_w * scale_i + padding)
		var test_h := padding + rows * (src_h * scale_i + header_h + padding)
		if test_w <= max_sheet_dim and test_h <= max_sheet_dim:
			break
		scale_i -= 1

	var cell_w := src_w * scale_i
	var cell_h := src_h * scale_i
	var bg_spec: String = str(opts.get("background", "checker"))
	var show_baseline: bool = bool(opts.get("show_baseline", true))
	var custom_labels: Array = opts.get("custom_labels", [])

	# Compute common baseline Y across all frames for alignment verification
	var common_baseline_y := -1
	if show_baseline:
		for img in frames_imgs:
			var r: Rect2i = img.get_used_rect()
			if r.has_area():
				var by := r.position.y + r.size.y
				if common_baseline_y < 0 or by > common_baseline_y:
					common_baseline_y = by

	var sheet_w := padding + cols * (cell_w + padding)
	var sheet_h := padding + rows * (cell_h + header_h + padding)
	var sheet := Image.create_empty(sheet_w, sheet_h, false, Image.FORMAT_RGBA8)
	sheet.fill(Color(0.08, 0.09, 0.12, 1.0))

	var border_col := Color(0.28, 0.31, 0.40, 1.0)
	var label_col := Color(0.90, 0.93, 1.0, 1.0)
	var base_guide_col := Color(0.20, 0.92, 0.65, 0.70)

	for i in range(n):
		var col_i := i % cols
		var row_i := int(i / cols)
		var cx := padding + col_i * (cell_w + padding)
		var cy := padding + row_i * (cell_h + header_h + padding)

		var fidx: int = int(frame_indices[i])
		var dur: float = float(durations[i]) if i < durations.size() else 1.0
		var label := ""
		if i < custom_labels.size() and str(custom_labels[i]) != "":
			label = str(custom_labels[i])
		else:
			label = "F%d" % fidx
			if absf(dur - 1.0) > 0.01:
				label += " %.1fX" % dur
		# Clip label strictly to cell width so adjacent cells never collide
		draw_mini_text(sheet, label, cx + 1, cy + 3, label_col, 1, cx + cell_w)

		var img: Image = frames_imgs[i].duplicate()
		if scale_i > 1:
			img.resize(cell_w, cell_h, Image.INTERPOLATE_NEAREST)
		var framed := apply_backdrop(img, bg_spec)
		var img_y := cy + header_h
		sheet.blit_rect(framed, Rect2i(0, 0, cell_w, cell_h), Vector2i(cx, img_y))

		if show_baseline and common_baseline_y > 0 and common_baseline_y <= src_h:
			var gy := img_y + mini(cell_h - 1, common_baseline_y * scale_i - 1)
			for gx in range(cx, cx + cell_w):
				if (gx & 3) < 2:
					sheet.set_pixel(gx, gy, sheet.get_pixel(gx, gy).blend(base_guide_col))

		# 1px border around cell
		for bx in range(cx - 1, cx + cell_w + 1):
			if bx >= 0 and bx < sheet_w:
				if img_y - 1 >= 0:
					sheet.set_pixel(bx, img_y - 1, border_col)
				if img_y + cell_h < sheet_h:
					sheet.set_pixel(bx, img_y + cell_h, border_col)
		for by in range(img_y - 1, img_y + cell_h + 1):
			if by >= 0 and by < sheet_h:
				if cx - 1 >= 0:
					sheet.set_pixel(cx - 1, by, border_col)
				if cx + cell_w < sheet_w:
					sheet.set_pixel(cx + cell_w, by, border_col)

	return sheet
