#!/usr/bin/env python3
"""Regression tests for glsl2hlsl.py's rewrites (python3 unity/tools/test_glsl2hlsl.py)."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from glsl2hlsl import convert  # noqa: E402


def conv(src, stage='fragment', **kw):
    return convert(src, 't', stage, **kw)[0]


def check(name, src, *wants, absent=(), **kw):
    out = conv(src, **kw)
    flat = ' '.join(out.split())
    for w in wants:
        assert ' '.join(w.split()) in flat, '%s: expected %r in\n%s' % (name, w, out)
    for a in absent:
        assert a not in flat, '%s: unexpected %r in\n%s' % (name, a, out)
    print('ok', name)


check('types + splat', 'void main() { vec3 a = vec3(0.0); vec2 b = vec2(a.x, 1.0); vec3 c = vec3(a.xy, 2.0); }',
      'float3 a = ((float3)(0.0));', 'float2 b = float2(a.x, 1.0);', 'float3 c = float3(a.xy, 2.0);')
check('splat of an expression', 'void main() { vec3 p3 = fract(vec3(p.xyx) * 0.1031); }', 'frac(((float3)(p.xyx)) * 0.1031)')
check('mat2 literal transposed', 'const mat2 R = mat2(0.8, 0.6, -0.6, 0.8); void main() {}',
      'static const float2x2 R = float2x2(0.8, -0.6, 0.6, 0.8);')
check('mat3 columns transposed', 'void main() { const mat3 S = mat3(vec3(1.0, 2.0, 3.0), vec3(4.0, 5.0, 6.0), vec3(7.0, 8.0, 9.0)); }',
      'float3x3(1.0, 4.0, 7.0, 2.0, 5.0, 8.0, 3.0, 6.0, 9.0)')
check('M * v, left-assoc with scalar', 'const mat2 R = mat2(1.0, 0.0, 0.0, 1.0); void main() { vec2 q = R * p * 0.43 - 4.1; }',
      'float2 q = mul(R, p) * 0.43 - 4.1;')
check('M * (expr)', 'const mat2 R = mat2(1.0, 0.0, 0.0, 1.0); void main() { float a = f(R * (p * 1.3) + 2.0); }', 'f(mul(R, (p * 1.3)) + 2.0)')
check('v * M', 'const mat2 R = mat2(1.0, 0.0, 0.0, 1.0); void main() { s += 0.6 * (a.yz * R); }', '0.6 * (mul(a.yz, R))')
check('M1 * M2 * v folds', 'void main() { vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      'mul(mul(projectionMatrix, modelViewMatrix), float4(position, 1.0))')
check('uniform mat4 * vec4', 'uniform mat4 uM; void main() { vec4 sc = uM * vec4(wp, 1.0); }', 'mul(uM, float4(wp, 1.0))')
check('matrix index untouched', 'void main() { vec2 r = vec2(projectionMatrix[0][0], projectionMatrix[1][1]) * rW; }',
      'float2(projectionMatrix[0][0], projectionMatrix[1][1]) * rW', absent=('mul(',))
check('atan two-arg only', 'void main() { float a = atan(y, x); float b = atan(z); }', 'atan2(y, x)', 'atan(z)')
check('texture sampling', 'uniform sampler2D uT; void main() { vec4 a = texture2D(uT, uv); float b = textureLod(uT, q, 0.0).r; }',
      'TEXTURE2D(uT); SAMPLER(sampler_uT);', 'SAMPLE_TEXTURE2D_LOD(uT, sampler_uT, uv, 0.0)', 'SAMPLE_TEXTURE2D_LOD(uT, sampler_uT, q, 0.0).r')
check('cube env', 'uniform sampler2D uEnvMap; void main() { vec3 e = textureCubeUV(uEnvMap, r, rough).rgb; }',
      'TEXTURECUBE(uEnvMap);', 'FL_TextureCubeUV(r, rough).rgb', cube=['uEnvMap'])
check('built-ins', 'void main() { float a = mix(x, y, t) + mod(p, 4096.0) + inversesqrt(q); gl_FragColor = vec4(a); }',
      'lerp(x, y, t) + glsl_mod(p, 4096.0) + rsqrt(q)', '_glFragColor = ((float4)(a));')
check('varyings / attributes / main', 'attribute float aSpacing; varying vec3 vWorld; void main() { vWorld = vec3(aSpacing); }',
      'static float aSpacing;', 'void t_main()', absent=('varying',), stage='vertex')
check('reserved names', 'void main() { float half = 0.5; float line = half * 2.0; }', 'float half_ = 0.5;', 'float line_ = half_ * 2.0;')
check('comma macro not splatted', '#define DZ 6.0, 24.0\nvoid main() { vec2 z = vec2(DZ); }', 'float2(DZ)', absent=('(float2)(DZ)',))
check('dropped function', 'float sunShadowR(vec3 wp, float rad);\nfloat sunShadowR(vec3 wp, float rad) { return 1.0; }\nvoid main() { float s = sunShadowR(p, 1.5); }',
      'float s = sunShadowR(p, 1.5);', absent=('return 1.0',), drop=['sunShadowR'])
check('three output chunks', 'void main() { gl_FragColor = vec4(c, 1.0);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}',
      '_glFragColor.rgb = toneMapping( _glFragColor.rgb );', absent=('#include', 'colorspace'))
check('point sprites', 'void main() { gl_PointSize = 3.0; vec2 c = gl_PointCoord - 0.5; }', '_glPointSize = 3.0;', absent=('gl_',))
check('mat3 of a matrix', 'void main() { vec3 g = mat3( viewMatrix ) * vec3( b.x, 0.0, b.y ); }',
      '#define FL_float3x3_viewMatrix ((float3x3)(viewMatrix))', 'mul(FL_float3x3_viewMatrix, float3( b.x, 0.0, b.y ))')
print('all glsl2hlsl tests passed')
