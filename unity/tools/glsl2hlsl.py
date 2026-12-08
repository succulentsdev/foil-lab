#!/usr/bin/env python3
"""glsl2hlsl.py — mechanical GLSL (three.js ShaderMaterial) -> Unity HLSL for the Foil Lab port.

The maths text is kept as written; only the language changes, so the Unity shaders compute what the web build computes:
  types          vecN / ivecN / bvecN / matN       -> floatN / intN / boolN / floatNxN
  constructors   vecN(x) with one argument          -> ((floatN)(x))        (HLSL has no scalar-splat constructor)
                 matN(...) of literals, column-major -> floatNxN(...) re-ordered row-major (the same matrix)
                 mat3(M) of a matrix                -> its upper-left block, ((float3x3)(M)) via a macro
  matrix maths   M * v  -> mul(M, v),   v * M -> mul(v, M)                 (M = any matrix-typed name)
  built-ins      mix fract mod inversesqrt dFdx dFdy atan(y, x) -> lerp frac glsl_mod rsqrt ddx ddy atan2
  textures       texture2D / texture / textureLod   -> SAMPLE_TEXTURE2D_LOD(t, sampler_t, uv, lod)   (all mip 0: every
                 texture these shaders read is mipless data or a render target, as in three; also keeps HLSL's
                 no-gradients-in-loops rule happy)
                 textureCubeUV(env, dir, rough)     -> FL_TextureCubeUV(dir, rough)   (Unity reflection probe)
  declarations   uniform sampler2D t                -> TEXTURE2D(t); SAMPLER(sampler_t);
                 varying                             -> collected into the shared interpolator struct
                 attribute                           -> static global, filled by the vertex wrapper
                 global const                        -> static const
  gl_*           gl_Position / gl_FragColor / gl_FragCoord -> _glPosition / _glFragColor / _glFragCoord
  main()         -> <prefix>_main()
Functions listed with --drop are removed (FoilLabGlslCompat.hlsl provides Unity versions, e.g. the shadow lookups).
HLSL reserved words used as identifiers get a trailing underscore.

usage: glsl2hlsl.py in.glsl out.hlsl --prefix water_fs [--stage vertex|fragment] [--drop f1,f2] [--cube uEnvMap]
                    [--varyings out_varyings.json]
"""
import argparse
import json
import re
import sys

RESERVED = {
    'line', 'point', 'triangle', 'lineadj', 'triangleadj', 'linear', 'centroid', 'nointerpolation', 'noperspective',
    'sample', 'half', 'double', 'dword', 'matrix', 'vector', 'string', 'texture', 'sampler', 'register', 'packoffset',
    'pass', 'technique', 'compile', 'shared', 'groupshared', 'extern', 'precise', 'snorm', 'unorm', 'row_major',
    'column_major', 'export', 'interface', 'class', 'namespace', 'unsigned', 'inline', 'cbuffer', 'tbuffer',
    'stateblock', 'fixed', 'real', 'min16float', 'min10float', 'min16int', 'min12int', 'min16uint', 'globallycoherent',
    'noise', 'lit', 'dst', 'rcp', 'mad', 'clip', 'sincos', 'msad4', 'mul', 'saturate', 'lerp', 'frac', 'rsqrt',
    'tex2D', 'asm', 'decl', 'pixelfragment', 'vertexfragment', 'emit', 'NULL', 'snorm', 'Buffer', 'in', 'out', 'inout',
}
# names Unity / URP headers already define as macros or functions (a GLSL helper of the same name gets renamed)
UNITY_TAKEN = {'Luminance', 'Hash', 'PI', 'TWO_PI', 'HALF_PI', 'INV_PI', 'FLT_EPS', 'FLT_MIN', 'FLT_MAX', 'Sq', 'Pow4'}

TYPE_RX = [
    (re.compile(r'\bvec([234])\b'), r'float\1'),
    (re.compile(r'\bivec([234])\b'), r'int\1'),
    (re.compile(r'\bbvec([234])\b'), r'bool\1'),
    (re.compile(r'\bmat([234])\b'), r'float\1x\1'),
]
FUNC_RX = [
    (re.compile(r'\bmix\s*\('), 'lerp('),
    (re.compile(r'\bfract\s*\('), 'frac('),
    (re.compile(r'\bmod\s*\('), 'glsl_mod('),
    (re.compile(r'\binversesqrt\s*\('), 'rsqrt('),
    (re.compile(r'\bdFdx\s*\('), 'ddx('),
    (re.compile(r'\bdFdy\s*\('), 'ddy('),
    (re.compile(r'\bgl_Position\b'), '_glPosition'),
    (re.compile(r'\bgl_FragColor\b'), '_glFragColor'),
    (re.compile(r'\bgl_FragCoord\b'), '_glFragCoord'),
    (re.compile(r'\bgl_PointCoord\b'), '_glPointCoord'),
    (re.compile(r'\bgl_PointSize\b'), '_glPointSize'),
]
BUILTIN_MATS = {'projectionMatrix', 'viewMatrix', 'modelViewMatrix', 'modelMatrix', 'normalMatrix'}


def strip_comments(s):
    out, i, n = [], 0, len(s)
    while i < n:
        if s.startswith('//', i):
            j = s.find('\n', i)
            i = n if j < 0 else j
        elif s.startswith('/*', i):
            j = s.find('*/', i + 2)
            i = n if j < 0 else j + 2
            out.append(' ')
        else:
            out.append(s[i])
            i += 1
    return ''.join(out)


def match_paren(s, i):
    """s[i] == '(' ; index of the matching ')'"""
    depth = 0
    for j in range(i, len(s)):
        c = s[j]
        if c == '(':
            depth += 1
        elif c == ')':
            depth -= 1
            if depth == 0:
                return j
    raise ValueError('unbalanced parentheses near: ' + s[i:i + 80])


def split_args(s):
    args, depth, cur = [], 0, []
    for c in s:
        if c in '([':
            depth += 1
        elif c in ')]':
            depth -= 1
        if c == ',' and depth == 0:
            args.append(''.join(cur).strip())
            cur = []
        else:
            cur.append(c)
    if ''.join(cur).strip() or args:
        args.append(''.join(cur).strip())
    return args


NUM = r'[-+]?(?:\d+\.\d*|\.\d+|\d+)(?:[eE][-+]?\d+)?'


def transpose_ctor(t, args):
    """column-major GLSL matN(...) of literal values -> row-major HLSL floatNxN(...) holding the same matrix"""
    n = int(t[5])
    if len(args) == n * n and all(re.fullmatch(NUM, a) for a in args):
        cols = [args[k * n:(k + 1) * n] for k in range(n)]
    elif len(args) == n and all(a.startswith('float%d(' % n) for a in args):
        cols = []
        for a in args:
            inner = split_args(a[a.index('(') + 1:-1])
            if len(inner) != n:
                return None
            cols.append(inner)
    else:
        return None
    rows = [[cols[c][r] for c in range(n)] for r in range(n)]
    return '%s(%s)' % (t, ', '.join(v for row in rows for v in row))


COMMA_MACROS = set()   # object-like #defines whose body holds a top-level comma: vecN(MACRO) is a multi-argument call


MAT_CASTS = {}   # FL_float3x3_M -> ((float3x3)(M)), from GLSL's one-argument matrix constructors of a matrix


def rewrite_calls(s, stage, cube):
    """recursive pass over calls: atan2, texture sampling, splat / matrix constructors"""
    out, i, n = [], 0, len(s)
    ident = re.compile(r'[A-Za-z_]\w*')
    while i < n:
        m = ident.match(s, i)
        if not m:
            out.append(s[i])
            i += 1
            continue
        name, j = m.group(0), m.end()
        k = j
        while k < n and s[k] in ' \t':
            k += 1
        if k >= n or s[k] != '(' or (i > 0 and s[i - 1] == '.'):
            out.append(name)
            i = j
            continue
        e = match_paren(s, k)
        inner = rewrite_calls(s[k + 1:e], stage, cube)
        args = split_args(inner)
        rep = None
        if name == 'atan' and len(args) == 2:
            rep = 'atan2(%s, %s)' % (args[0], args[1])
        elif name in ('texture2D', 'texture') and len(args) == 2:
            rep = 'SAMPLE_TEXTURE2D_LOD(%s, sampler_%s, %s, 0.0)' % (args[0], args[0], args[1])
        elif name == 'textureLod' and len(args) == 3:
            rep = 'SAMPLE_TEXTURE2D_LOD(%s, sampler_%s, %s, %s)' % (args[0], args[0], args[1], args[2])
        elif name == 'textureCubeUV' and len(args) == 3:
            rep = 'FL_TextureCubeUV(%s, %s)' % (args[1], args[2])
        elif re.fullmatch(r'(float|int|bool)[234]', name) and len(args) == 1 and args[0] not in COMMA_MACROS:
            rep = '((%s)(%s))' % (name, args[0])
        elif re.fullmatch(r'float([234])x\1', name) and len(args) == 1 and re.fullmatch(r'[A-Za-z_]\w*', args[0].strip()):
            # mat3( viewMatrix ): the upper-left block, as an HLSL cast; a named macro so M * v still becomes mul()
            rep = 'FL_%s_%s' % (name, args[0].strip())
            MAT_CASTS[rep] = '((%s)(%s))' % (name, args[0].strip())
        elif re.fullmatch(r'float([234])x\1', name):
            rep = transpose_ctor(name, args)
            if rep is None:
                raise ValueError('matrix constructor with non-literal arguments needs a hand port: %s(%s)' % (name, inner[:80]))
        out.append(rep if rep is not None else '%s(%s)' % (name, inner))
        i = e + 1
    return ''.join(out)


def operand_after(s, i):
    """end index of the primary expression starting at s[i] (after optional spaces / unary sign)"""
    n = len(s)
    while i < n and s[i] in ' \t\n':
        i += 1
    if i < n and s[i] in '-+':
        i += 1
    if i < n and s[i] == '(':
        j = match_paren(s, i) + 1
    else:
        m = re.compile(r'(?:%s|[A-Za-z_]\w*)' % NUM).match(s, i)
        if not m:
            raise ValueError('no operand at: ' + s[i:i + 60])
        j = m.end()
        if j < n and s[j] == '(':
            j = match_paren(s, j) + 1
    while j < n:   # member access / swizzle / indexing
        if s[j] == '.':
            m = re.compile(r'\.[A-Za-z_]\w*').match(s, j)
            j = m.end()
        elif s[j] == '[':
            depth = 0
            while True:
                if s[j] == '[':
                    depth += 1
                elif s[j] == ']':
                    depth -= 1
                    if depth == 0:
                        j += 1
                        break
                j += 1
        else:
            break
    return j


def operand_before(s, i):
    """start index of the primary expression that ends just before s[i] (spaces skipped)"""
    j = i
    while j > 0 and s[j - 1] in ' \t\n':
        j -= 1
    end = j
    while True:
        if j > 0 and s[j - 1] == ']':
            depth = 0
            while True:
                j -= 1
                if s[j] == ']':
                    depth += 1
                elif s[j] == '[':
                    depth -= 1
                    if depth == 0:
                        break
            continue
        if j > 0 and s[j - 1] == ')':
            depth = 0
            while True:
                j -= 1
                if s[j] == ')':
                    depth += 1
                elif s[j] == '(':
                    depth -= 1
                    if depth == 0:
                        break
            m = re.search(r'[A-Za-z_]\w*\s*$', s[:j])   # a call: include the function name
            if m:
                j = m.start()
        else:
            m = re.search(r'(?:[A-Za-z_]\w*|%s)$' % NUM, s[:j])
            if not m:
                raise ValueError('no operand before: ' + s[max(0, i - 60):i])
            j = m.start()
        if j > 0 and s[j - 1] == '.':
            j -= 1
            continue
        break
    return j, end


def rewrite_mul(s, mats):
    if not mats:
        return s
    names = '|'.join(sorted(mats, key=len, reverse=True))
    rx_left = re.compile(r'(?<![\w.])(%s)\s*\*(?!=)' % names)            # M * x
    rx_right = re.compile(r'\*\s*(%s)\b(?!\s*\[)' % names)                 # x * M
    for _ in range(10000):
        m = rx_left.search(s)
        if m:
            j = operand_after(s, m.end())
            x = s[m.end():j].strip()
            expr = 'mul(%s, %s)' % (m.group(1), x)
            # M1 * M2 * v: the product of two matrices is a matrix, so keep folding left-to-right
            while x in mats:
                nm = re.compile(r'\s*\*(?!=)').match(s, j)
                if not nm:
                    break
                k = operand_after(s, nm.end())
                x = s[nm.end():k].strip()
                expr = 'mul(%s, %s)' % (expr, x)
                j = k
            s = s[:m.start()] + expr + s[j:]
            continue
        m = rx_right.search(s)
        if m:
            a, e = operand_before(s, m.start())
            s = s[:a] + 'mul(%s, %s)' % (s[a:e].strip(), m.group(1)) + s[m.end():]
            continue
        return s
    raise RuntimeError('matrix rewrite did not converge')


def drop_functions(s, names):
    for fn in names:
        while True:
            m = re.search(r'\b[\w]+\s+%s\s*\(([^)]*)\)\s*\{' % re.escape(fn), s)
            if not m:
                break
            depth, j = 0, m.end() - 1
            while True:
                if s[j] == '{':
                    depth += 1
                elif s[j] == '}':
                    depth -= 1
                    if depth == 0:
                        break
                j += 1
            s = s[:m.start()] + '/* %s: FoilLabGlslCompat.hlsl */' % fn + s[j + 1:]
        s = re.sub(r'\b[\w]+\s+%s\s*\([^)]*\)\s*;' % re.escape(fn), '', s)   # forward declarations
    return s


def convert(src, prefix, stage, drop=(), cube=()):
    s = strip_comments(src)
    s = re.sub(r'^\s*precision\s+\w+\s+\w+\s*;\s*$', '', s, flags=re.M)
    # three's output chunks: tone mapping is a function in FoilLabGlslCompat.hlsl; the sRGB encode is the GPU's
    s = re.sub(r'#include\s*<tonemapping_fragment>', 'gl_FragColor.rgb = toneMapping( gl_FragColor.rgb );', s)
    s = re.sub(r'#include\s*<[^>]+>', '', s)
    s = re.sub(r'^\s*uniform\s+mat4\s+(projectionMatrix|viewMatrix|modelMatrix|modelViewMatrix)\s*;', '', s, flags=re.M)
    for rx, rep in TYPE_RX:
        s = rx.sub(rep, s)
    for rx, rep in FUNC_RX:
        s = rx.sub(rep, s)
    s = drop_functions(s, drop)

    # global declarations, line by line with brace depth
    varyings, attributes, lines, depth = [], [], [], 0
    for line in s.split('\n'):
        st = line.strip()
        if depth == 0:
            def samp(m):
                t = m.group(1)
                return ('TEXTURECUBE(%s); SAMPLER(sampler_%s);' if t in cube else 'TEXTURE2D(%s); SAMPLER(sampler_%s);') % (t, t)

            def vary(m):
                varyings.append((m.group(1), m.group(2)))
                return ''

            def attr(m):
                attributes.append((m.group(1), m.group(2)))
                return 'static %s %s;' % (m.group(1), m.group(2))
            line = re.sub(r'^(\s*)const\s', r'\1static const ', line)
            line = re.sub(r'\buniform\s+sampler2D\s+(\w+)\s*;', samp, line)
            line = re.sub(r'\bvarying\s+(\w+)\s+(\w+)\s*;', vary, line)
            line = re.sub(r'\battribute\s+(\w+)\s+(\w+)\s*;', attr, line)
        depth += line.count('{') - line.count('}')
        lines.append(line)
    s = '\n'.join(lines)

    COMMA_MACROS.clear()
    MAT_CASTS.clear()
    for name, body in re.findall(r'^\s*#define\s+(\w+)[ \t]+(.+)$', s, re.M):
        if len(split_args(body)) > 1:
            COMMA_MACROS.add(name)
    s = rewrite_calls(s, stage, set(cube))
    mats = set(BUILTIN_MATS)
    mats |= {m[1] for m in re.findall(r'\bfloat([234])x\1\s+(\w+)', s)}
    mats |= {m[0] for m in re.findall(r'\b(\w+)\s*=\s*float([234])x\2\(', s)}
    mats |= set(MAT_CASTS)
    s = rewrite_mul(s, mats)
    if MAT_CASTS:
        s = ''.join('#define %s %s\n' % kv for kv in sorted(MAT_CASTS.items())) + s

    # reserved / taken identifiers used as names
    declared = set(re.findall(r'\b(?:float[234]?(?:x[234])?|int[234]?|bool[234]?|void)\s+([A-Za-z_]\w*)', s))
    for name in sorted(declared & (RESERVED | UNITY_TAKEN)):
        s = re.sub(r'(?<![\w.])%s\b' % re.escape(name), name + '_', s)
    s = re.sub(r'\bvoid\s+main\s*\(\s*\)', 'void %s_main()' % prefix, s)
    s = re.sub(r'\n\s*\n\s*\n+', '\n\n', s)
    return s.strip() + '\n', varyings, attributes


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('src')
    ap.add_argument('dst')
    ap.add_argument('--prefix', required=True)
    ap.add_argument('--stage', default='fragment')
    ap.add_argument('--drop', default='')
    ap.add_argument('--cube', default='')
    ap.add_argument('--varyings')
    ap.add_argument('--source-note', default='')
    a = ap.parse_args()
    src = open(a.src).read()
    out, var, attr = convert(src, a.prefix, a.stage, [d for d in a.drop.split(',') if d], [c for c in a.cube.split(',') if c])
    head = ('// GENERATED by unity/tools/glsl2hlsl.py from %s — do not edit; rerun unity/tools/build_shaders.sh.\n'
            '// Stage: %s. Attributes: %s. Varyings: %s.\n') % (a.source_note or a.src, a.stage,
                                                              ', '.join(n for _, n in attr) or '-', ', '.join(n for _, n in var) or '-')
    open(a.dst, 'w').write(head + out)
    if a.varyings:
        json.dump({'varyings': var, 'attributes': attr}, open(a.varyings, 'w'))


if __name__ == '__main__':
    main()
