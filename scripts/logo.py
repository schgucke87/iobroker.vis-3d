"""vis-3d logo: an isometric house in exploded view – roof, upper floor and ground floor float apart.

The PNG app icons are rendered from these SVGs (see README, "Logo").
"""
import math

C, Sn = math.cos(math.radians(30)), math.sin(math.radians(30))

def iso(x, y, z):
    """model: x to the right-front, z to the left-front, y up  ->  unscaled screen (y down)"""
    # nearer points (larger x + z) lie lower on the screen: seen from the front, above
    return ((x - z) * C, -y + (x + z) * Sn)

W, D, H = 2.1, 1.25, 0.42         # footprint (x, z) and storey height – wide, so the icon fills its square
GAP = 0.42                       # air between the parts
x0, x1, z0, z1 = -W / 2, W / 2, -D / 2, D / 2

shapes = []                      # (kind, points-in-model, attrs)
def face(pts, fill, extra=''):
    shapes.append(('poly', pts, 'fill="%s"%s' % (fill, extra)))
def seg(a, b, stroke, w, extra=''):
    shapes.append(('line', [a, b], 'stroke="%s" stroke-width="%s" stroke-linecap="round"%s' % (stroke, w, extra)))

def window_on_x1(y, zc, w, h):   # on the right-front face (x = x1)
    face([(x1, y, zc - w / 2), (x1, y, zc + w / 2), (x1, y + h, zc + w / 2), (x1, y + h, zc - w / 2)], '#ffd27a')
def window_on_z1(y, xc, w, h):   # on the left-front face (z = z1)
    face([(xc - w / 2, y, z1), (xc + w / 2, y, z1), (xc + w / 2, y + h, z1), (xc - w / 2, y + h, z1)], '#ffd27a')

def storey(y, plan, windows_z1, windows_x1, door=False):
    top = y + H
    # faces
    face([(x0, y, z1), (x1, y, z1), (x1, top, z1), (x0, top, z1)], 'url(#wallL)')
    face([(x1, y, z0), (x1, y, z1), (x1, top, z1), (x1, top, z0)], 'url(#wallR)')
    face([(x0, top, z0), (x1, top, z0), (x1, top, z1), (x0, top, z1)], 'url(#floor)')
    # the plan on top: room walls as lines
    for a, b in plan:
        seg((a[0], top, a[1]), (b[0], top, b[1]), '#8aa0cf', 5)
    # outer wall band around the top (wall thickness)
    t = 0.055
    face([(x0, top, z0), (x1, top, z0), (x1, top, z0 + t), (x0, top, z0 + t)], '#ffffff')
    face([(x0, top, z0), (x0 + t, top, z0), (x0 + t, top, z1), (x0, top, z1)], '#ffffff')
    face([(x0, top, z1 - t), (x1, top, z1 - t), (x1, top, z1), (x0, top, z1)], '#ffffff')
    face([(x1 - t, top, z0), (x1, top, z0), (x1, top, z1), (x1 - t, top, z1)], '#ffffff')
    for xc in windows_z1:
        window_on_z1(y + 0.17, xc, 0.2, 0.18)
    for zc in windows_x1:
        window_on_x1(y + 0.17, zc, 0.2, 0.18)
    if door:
        face([(0.5, y, z1), (0.7, y, z1), (0.7, y + 0.32, z1), (0.5, y + 0.32, z1)], '#2d4f9e')

def roof(y):
    ov, ridge = 0.1, 0.62
    rx0, rx1, rz0, rz1 = x0 - ov, x1 + ov, z0 - ov, z1 + ov
    # gable wall on the right-front end
    face([(x1, y, z0), (x1, y, z1), (x1, y + ridge - 0.04, 0)], 'url(#wallR)')
    # round window in the gable
    shapes.append(('circle', [(x1, y + 0.2, 0)], 'r="0.07" fill="#ffd27a"'))
    # front slope
    face([(rx0, y, rz1), (rx1, y, rz1), (rx1, y + ridge, 0), (rx0, y + ridge, 0)], 'url(#roofFront)')
    for k in range(1, 4):
        f = k / 4
        seg((rx0 + 0.02, y + ridge * f, rz1 * (1 - f)), (rx1 - 0.02, y + ridge * f, rz1 * (1 - f)), '#c04f35', 3, ' opacity="0.55"')
    # roof edge along the gable
    face([(rx1, y, rz1), (rx1, y + ridge, 0), (rx1, y + ridge + 0.06, 0), (rx1, y + 0.06, rz1)], '#9b3a27')
    face([(rx1, y, rz0), (rx1, y + ridge, 0), (rx1, y + ridge + 0.06, 0), (rx1, y + 0.06, rz0)], '#9b3a27')
    # chimney on the front slope
    cx, cz, cw = -0.62, 0.18, 0.14
    base = y + ridge * (1 - (cz + cw) / rz1) - 0.02
    top = base + 0.3
    face([(cx, base, cz + cw), (cx + cw, base, cz + cw), (cx + cw, top, cz + cw), (cx, top, cz + cw)], '#f4f6fb')
    face([(cx + cw, base, cz), (cx + cw, base, cz + cw), (cx + cw, top, cz + cw), (cx + cw, top, cz)], '#cfd8ee')
    face([(cx, top, cz), (cx + cw, top, cz), (cx + cw, top, cz + cw), (cx, top, cz + cw)], '#ffffff')

def guides(levels):
    for (x, z) in [(x0, z1), (x1, z1), (x1, z0)]:
        for a, b in levels:
            seg((x, a, z), (x, b, z), '#ffffff', 3, ' stroke-dasharray="1 9" opacity="0.8"')

y0 = 0.0
y1 = y0 + H + GAP
y2 = y1 + H + GAP
guides([(y0 + H, y1), (y1 + H, y2)])
storey(y0, [((0.05, z0), (0.05, z1)), ((0.05, 0.08), (x1, 0.08))], [-0.7, -0.25], [-0.3, 0.3], door=True)
storey(y1, [((0.3, z0), (0.3, z1)), ((x0, -0.08), (0.3, -0.08))], [-0.7, -0.25, 0.6], [-0.3, 0.3])
roof(y2)

def render(maskable=False):
    pts = [iso(*p) for kind, ps, _ in shapes for p in ps]
    xs, ys = [p[0] for p in pts], [p[1] for p in pts]
    w, h = max(xs) - min(xs), max(ys) - min(ys)
    box = 512 * (0.6 if maskable else 0.8)
    s = box / max(w, h)
    ox = 256 - (min(xs) + w / 2) * s
    oy = 256 - (min(ys) + h / 2) * s + (6 if not maskable else 4)
    P = lambda p: (ox + iso(*p)[0] * s, oy + iso(*p)[1] * s)
    out = []
    # soft shadow on the "ground" under the house
    gx, gy = P((0, -0.25, 0))
    out.append('<ellipse cx="%.1f" cy="%.1f" rx="%.1f" ry="%.1f" fill="#0b1d4d" opacity="0.28" filter="url(#blur)"/>' % (gx, gy, 0.95 * s, 0.42 * s))
    for kind, ps, attrs in shapes:
        if kind == 'poly':
            out.append('<polygon points="%s" %s/>' % (' '.join('%.1f,%.1f' % P(p) for p in ps), attrs))
        elif kind == 'line':
            (a, b) = (P(ps[0]), P(ps[1]))
            out.append('<line x1="%.1f" y1="%.1f" x2="%.1f" y2="%.1f" %s/>' % (a[0], a[1], b[0], b[1], attrs.replace('stroke-width="5"', 'stroke-width="%.1f"' % (s * 0.022)).replace('stroke-width="3"', 'stroke-width="%.1f"' % (s * 0.014))))
        elif kind == 'circle':
            c = P(ps[0])
            r = float(attrs.split('"')[1]) * s
            # a circle on the right-front face appears as a sheared ellipse
            out.append('<ellipse cx="%.1f" cy="%.1f" rx="%.1f" ry="%.1f" fill="#ffd27a" transform="rotate(-30 %.1f %.1f)"/>' % (c[0], c[1], r * 0.62, r * 1.05, c[0], c[1]))
    bg = '<rect width="512" height="512" fill="url(#bg)"/>' if maskable else '<rect width="512" height="512" rx="114" fill="url(#bg)"/>'
    defs = '''<defs>
  <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#5b8ff2"/><stop offset="1" stop-color="#2546a0"/></linearGradient>
  <linearGradient id="floor" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f8f4ea"/><stop offset="1" stop-color="#eadfca"/></linearGradient>
  <linearGradient id="wallL" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#e3e9f6"/></linearGradient>
  <linearGradient id="wallR" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#d3ddf3"/><stop offset="1" stop-color="#b7c5e8"/></linearGradient>
  <linearGradient id="roofFront" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#e2654a"/><stop offset="1" stop-color="#f3906b"/></linearGradient>
  <filter id="blur" x="-30%" y="-60%" width="160%" height="220%"><feGaussianBlur stdDeviation="10"/></filter>
</defs>'''
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">\n%s\n%s\n%s\n</svg>\n' % (defs, bg, '\n'.join(out))

def render_badge(size=96):
    """Android's small notification icon (status bar, always-on display): only its shape counts –
    the exploded house as a white silhouette on transparent ground. Shown at about 24 px, so the
    parts float further apart than in the logo, and thin cuts mark the edges of the storeys."""
    step, extra = H + GAP, 0.42
    lift = lambda p: (p[0], p[1] + extra * min(2, int((p[1] + 1e-6) // step)), p[2])
    polys = [[lift(p) for p in ps] for kind, ps, attrs in shapes if kind == 'poly' and not any(c in attrs for c in ('#ffd27a', '#2d4f9e', '#9b3a27'))]
    pts = [iso(*p) for ps in polys for p in ps]
    xs, ys = [p[0] for p in pts], [p[1] for p in pts]
    w, h = max(xs) - min(xs), max(ys) - min(ys)
    s = size * 0.94 / max(w, h)
    ox = size / 2 - (min(xs) + w / 2) * s
    oy = size / 2 - (min(ys) + h / 2) * s
    P = lambda p: (ox + iso(*p)[0] * s, oy + iso(*p)[1] * s)
    fill = ['<polygon points="%s" fill="#fff"/>' % ' '.join('%.2f,%.2f' % P(p) for p in ps) for ps in polys]
    # cuts: the front edges of each storey's top – a little 3D at that size
    cut = []
    for i in range(2):
        top = i * step + H
        for a, b in [((x0, top, z1), (x1, top, z1)), ((x1, top, z0), (x1, top, z1))]:
            (ax, ay), (bx, by) = P(lift(a)), P(lift(b))
            cut.append('<line x1="%.2f" y1="%.2f" x2="%.2f" y2="%.2f" stroke="#000" stroke-width="%.2f" stroke-linecap="round"/>' % (ax, ay, bx, by, size * 0.045))
    return ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 %d %d">\n<mask id="m"><rect width="%d" height="%d" fill="#000"/>\n%s\n%s\n</mask>\n'
            '<rect width="%d" height="%d" fill="#fff" mask="url(#m)"/>\n</svg>\n') % (size, size, size, size, '\n'.join(fill), '\n'.join(cut), size, size)

if __name__ == '__main__':
    # usage: python3 scripts/logo.py  -> admin/vis-3d.svg, src-www/public/icons/logo.svg, logo-maskable.svg, badge.svg
    import os
    root = os.path.join(os.path.dirname(__file__), '..')
    open(os.path.join(root, 'admin', 'vis-3d.svg'), 'w').write(render())
    open(os.path.join(root, 'src-www', 'public', 'icons', 'logo.svg'), 'w').write(render())
    open(os.path.join(root, 'src-www', 'public', 'icons', 'logo-maskable.svg'), 'w').write(render(maskable=True))
    open(os.path.join(root, 'src-www', 'public', 'icons', 'badge.svg'), 'w').write(render_badge())
    print('logo written')
