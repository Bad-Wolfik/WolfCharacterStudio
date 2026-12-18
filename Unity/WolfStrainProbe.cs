using UnityEngine;

// Development only. BakeMesh allocates CPU time; remove after the test.
[RequireComponent(typeof(SkinnedMeshRenderer))]
public sealed class WolfStrainProbe : MonoBehaviour
{
    [Min(1)] public int frames = 300;
    SkinnedMeshRenderer garment;
    Mesh baked;
    int[] tri;
    float[] rest;
    int count, maxSmall, maxLarge, psd;
    float maxWeight;

    static float Area(Vector3[] p, int[] t, int i) =>
        Vector3.Cross(p[t[i+1]]-p[t[i]], p[t[i+2]]-p[t[i]]).magnitude;

    void Start()
    {
        garment = GetComponent<SkinnedMeshRenderer>();
        var mesh = garment.sharedMesh;
        if (!mesh || !mesh.isReadable) {
            Debug.LogError("Wolf: enable Read/Write on the garment mesh.",this);
            enabled=false;
            return;
        }
        tri=mesh.triangles;
        rest=new float[tri.Length/3];
        var v=mesh.vertices;
        for(int i=0;i<tri.Length;i+=3) rest[i/3]=Area(v,tri,i);
        for(int i=0;i<mesh.blendShapeCount;i++)
            if(mesh.GetBlendShapeName(i).Contains("WolfPSD_")) psd++;
        baked=new Mesh();
    }

    void LateUpdate()
    {
        garment.BakeMesh(baked,false);
        var v=baked.vertices;
        if (v.Length!=garment.sharedMesh.vertexCount) { enabled=false; return; }
        int small=0,large=0;
        for(int i=0;i<tri.Length;i+=3){
            if(rest[i/3]<=1e-8f) continue;
            float ratio=Area(v,tri,i)/rest[i/3];
            if(ratio<.25f) small++;
            if(ratio>2f) large++;
        }
        maxSmall=Mathf.Max(maxSmall,small);
        maxLarge=Mathf.Max(maxLarge,large);
        var mesh=garment.sharedMesh;
        for(int i=0;i<mesh.blendShapeCount;i++)
            if(mesh.GetBlendShapeName(i).Contains("WolfPSD_"))
                maxWeight=Mathf.Max(maxWeight,Mathf.Abs(garment.GetBlendShapeWeight(i)));
        if(++count>=frames){
            Debug.Log($"Wolf {name}: frames={count}, peak compressed={maxSmall}, peak stretched={maxLarge}, WolfPSD={psd}, max weight={maxWeight}",this);
            enabled=false;
        }
    }

    void OnDestroy(){ if(baked) Destroy(baked); }
}
