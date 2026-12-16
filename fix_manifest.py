import json, os
mapping = {
 "tiny_face_detector_model-weights_manifest.json": ["tiny_face_detector_model-shard1"],
 "face_landmark_68_tiny_model-weights_manifest.json": ["face_landmark_68_tiny_model-shard1"],
 "face_recognition_model-weights_manifest.json": ["face_recognition_model-shard1","face_recognition_model-shard2"],
}
for name, paths in mapping.items():
    p = os.path.join("models", name)
    data = json.load(open(p, encoding="utf-8"))
    n = 0
    for group in data:
        for w in group.get("weights", []):
            w["paths"] = paths
            n += 1
    json.dump(data, open(p, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    print(name, "已补 paths，权重项", n, "个 ->", paths)
