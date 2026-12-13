extends SceneTree

func _add_checked(packer: PCKPacker, dst: String, src: String) -> bool:
	var err := packer.add_file(dst, src)
	if err != OK:
		push_error("Failed adding '%s' -> '%s' (err=%d)" % [src, dst, err])
		return false
	return true


func _init():
	var packer = PCKPacker.new()
	var output_path := OS.get_environment("PIX_MCP_PCK_OUTPUT")
	if output_path.is_empty():
		output_path = "PixMcpBridge-dev.pck"
	var err = packer.pck_start(output_path)
	if err != OK:
		print("Error starting PCK: %s" % err)
		quit(1)
		return

	var prefix = "res://src/Extensions/PixMcpBridge/"
	var plugin_dir = "pixelorama-plugin/"
	if not FileAccess.file_exists(plugin_dir + "extension.json"):
		if FileAccess.file_exists("res://pixelorama-plugin/extension.json"):
			plugin_dir = "res://pixelorama-plugin/"

	var required := [
		["extension.json", "extension.json"],
		["Main.tscn", "Main.tscn"],
		["Main.gd", "Main.gd"],
		["compositor.gd", "compositor.gd"],
		["qa_engine.gd", "qa_engine.gd"],
		["command_handler.gd", "command_handler.gd"],
	]
	for pair in required:
		if not _add_checked(packer, prefix + pair[0], plugin_dir + pair[1]):
			quit(1)
			return

	# Package GIF exporter shaders to fix root/relative load resolution in Godot 4
	var similar_shader = plugin_dir + "lookup_similar.gdshader"
	if not FileAccess.file_exists(similar_shader):
		similar_shader = "pixelorama-source/addons/gdgifexporter/lookup_similar.gdshader"
	var color_shader = plugin_dir + "lookup_color.gdshader"
	if not FileAccess.file_exists(color_shader):
		color_shader = "pixelorama-source/addons/gdgifexporter/lookup_color.gdshader"
	if FileAccess.file_exists(similar_shader):
		if not _add_checked(packer, "res://lookup_similar.gdshader", similar_shader):
			quit(1)
			return
		if not _add_checked(packer, "res://addons/gdgifexporter/lookup_similar.gdshader", similar_shader):
			quit(1)
			return
	if FileAccess.file_exists(color_shader):
		if not _add_checked(packer, "res://lookup_color.gdshader", color_shader):
			quit(1)
			return
		if not _add_checked(packer, "res://addons/gdgifexporter/lookup_color.gdshader", color_shader):
			quit(1)
			return
	if FileAccess.file_exists(plugin_dir + "converter.gd"):
		if not _add_checked(packer, "res://addons/gdgifexporter/converter.gd", plugin_dir + "converter.gd"):
			quit(1)
			return

	err = packer.flush(true)
	if err != OK:
		print("Error flushing PCK: %s" % err)
		quit(1)
		return

	# Ensure PCK header targets Godot 4.7.0 so Pixelorama 1.2.4 (Godot 4.7.1) and 1.2.5+ (Godot 4.8)
	# both load the PCK seamlessly even when packed using Godot 4.8+.
	var fa := FileAccess.open(output_path, FileAccess.READ_WRITE)
	if fa != null:
		fa.seek(8)
		var ver_major := fa.get_32()
		var ver_minor := fa.get_32()
		if ver_major == 4 and ver_minor > 7:
			fa.seek(12)
			fa.store_32(7)
			fa.store_32(0)
		fa.close()

	print("Successfully packed %s (not installed or copied)" % output_path)

	quit(0)
