// GlbTFastLoader.cs — the .glb boat loader (phase 7b) on glTFast. Compiled only when the glTFast package is installed (FoilLab.Glb.asmdef's
// define constraint); it registers itself with GlbBoatView at startup. Draco-compressed models (the add-boat pipeline's) also need the
// Draco for Unity package (com.unity.cloud.draco) that glTFast uses. Not compiled or run here: written against glTFast's documented
// GltfImport API (Load a URI, InstantiateMainSceneAsync under a parent).
using System;
using System.Threading.Tasks;
using GLTFast;
using UnityEngine;

namespace FoilLab
{
    static class GlbTFastLoader
    {
        [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.BeforeSceneLoad)]
        static void Register() { GlbBoatView.Loader = Load; }

        static async Task<bool> Load(string path, Transform parent)
        {
            var gltf = new GltfImport();
            if (!await gltf.Load(new Uri(path).AbsoluteUri)) return false;
            return await gltf.InstantiateMainSceneAsync(parent);
        }
    }
}
